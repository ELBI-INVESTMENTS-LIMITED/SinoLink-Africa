import 'dart:async';
import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/api/api_client.dart' show isOffline;
import '../../core/api/presigned_upload.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import 'chat_socket.dart';

class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key, required this.threadId, required this.title});
  final String threadId;
  final String title;

  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  // Newest first, matching the API; the list is reversed so the latest message sits at the bottom.
  final List<Json> _messages = [];
  bool _loading = true;
  bool _failed = false;
  bool _sending = false;
  // Messages that could not be sent because the phone was offline. They are kept and retried (NFR-USA-02).
  final List<({String text, List<String> keys})> _unsent = [];
  Timer? _retryTimer;
  // FR-MSG-06: who has blocked whom in this conversation.
  bool _blockedByMe = false;
  bool _blockedByThem = false;
  // The other person is typing: shown under their name for a few seconds after each signal.
  bool _peerTyping = false;
  Timer? _typingTimer;
  DateTime _lastTypingSent = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    _load();
    _loadBlock();
  }

  Future<void> _loadBlock() async {
    try {
      final r = await ref.read(dioProvider).get('/threads/${widget.threadId}/block');
      if (mounted) {
        setState(() {
          _blockedByMe = r.data['blockedByMe'] == true;
          _blockedByThem = r.data['blockedByThem'] == true;
        });
      }
    } catch (_) {
      // The menu still works; sending is checked by the server either way.
    }
  }

  void _toast(String text) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  Future<void> _toggleBlock() async {
    final l = AppLocalizations.of(context);
    if (!_blockedByMe) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (d) => AlertDialog(
          content: Text(l.blockConfirm),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d, false), child: Text(l.cancel)),
            TextButton(onPressed: () => Navigator.pop(d, true), child: Text(l.chatBlock)),
          ],
        ),
      );
      if (ok != true) return;
    }
    try {
      final dio = ref.read(dioProvider);
      if (_blockedByMe) {
        await dio.delete('/threads/${widget.threadId}/block');
      } else {
        await dio.post('/threads/${widget.threadId}/block');
      }
      if (mounted) setState(() => _blockedByMe = !_blockedByMe);
    } catch (_) {
      if (mounted) _toast(l.blockFailed);
    }
  }

  // Machine translation of one message into the language the app is showing (FR-MSG-08); null when it is unavailable.
  Future<String?> _translate(Json message) async {
    final l = AppLocalizations.of(context);
    final target = Localizations.localeOf(context).languageCode == 'zh' ? 'zh' : 'en';
    try {
      final r = await ref.read(dioProvider).post('/threads/${widget.threadId}/messages/${message['id']}/translate', data: {'target': target});
      return r.data['text'] as String?;
    } catch (_) {
      if (mounted) _toast(l.translateFailed);
      return null;
    }
  }

  // Reports the conversation, or one message when `message` is given (the server keeps a copy for the reviewer).
  Future<void> _report({Json? message}) async {
    final l = AppLocalizations.of(context);
    final text = await showDialog<String>(context: context, builder: (_) => _ReasonDialog(title: message == null ? l.reportTitle : l.reportMessageTitle));
    if (text == null) return;
    try {
      await ref.read(dioProvider).post(
            '/threads/${widget.threadId}/report',
            data: {'reason': text, if (message != null) 'messageId': message['id']},
            options: idempotent(),
          );
      if (mounted) _toast(l.reportSent);
    } catch (_) {
      if (mounted) _toast(l.reportFailed);
    }
  }

  @override
  void dispose() {
    _typingTimer?.cancel();
    _retryTimer?.cancel();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final r = await ref.read(dioProvider).get('/threads/${widget.threadId}/messages', queryParameters: {'limit': 50});
      final items = [for (final m in r.data['items'] as List) Map<String, dynamic>.from(m as Map)];
      if (mounted) setState(() => _messages..clear()..addAll(items));
      _markRead();
    } catch (_) {
      if (mounted) _failed = true;
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _markRead() => ref.read(dioProvider).post('/threads/${widget.threadId}/read').catchError((_) => Response(requestOptions: RequestOptions()));

  // Ignore repeats: the sender gets the message both from the send response and from the socket.
  void _add(Json m) {
    if (_messages.any((x) => x['id'] == m['id'])) return;
    setState(() => _messages.insert(0, m));
  }

  void _onTyped(String _) {
    final now = DateTime.now();
    if (now.difference(_lastTypingSent) < const Duration(seconds: 2)) return;
    _lastTypingSent = now;
    sendTyping(widget.threadId);
  }

  Future<void> _send({List<String> attachmentKeys = const []}) async {
    final l = AppLocalizations.of(context);
    final text = _input.text.trim();
    if (text.isEmpty && attachmentKeys.isEmpty) return;
    setState(() => _sending = true);
    try {
      final r = await ref.read(dioProvider).post(
            '/threads/${widget.threadId}/messages',
            data: {'body': text, if (attachmentKeys.isNotEmpty) 'attachmentKeys': attachmentKeys},
            options: idempotent(),
          );
      _input.clear();
      _add(Map<String, dynamic>.from(r.data as Map));
    } on DioException catch (e) {
      if (isOffline(e)) {
        // Keep what was written; it goes out by itself when the connection is back.
        _input.clear();
        if (mounted) setState(() => _unsent.add((text: text, keys: attachmentKeys)));
        _retryTimer ??= Timer.periodic(const Duration(seconds: 8), (_) => _flushUnsent());
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.messageFailed)));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _flushUnsent() async {
    if (_unsent.isEmpty) {
      _retryTimer?.cancel();
      _retryTimer = null;
      return;
    }
    final next = _unsent.first;
    try {
      final r = await ref.read(dioProvider).post('/threads/${widget.threadId}/messages', data: {'body': next.text, if (next.keys.isNotEmpty) 'attachmentKeys': next.keys}, options: idempotent());
      _add(Map<String, dynamic>.from(r.data as Map));
      if (mounted) setState(() => _unsent.remove(next));
    } on DioException catch (e) {
      // Still offline: try again later. Any other answer means the server refused it, so drop it rather than loop.
      if (!isOffline(e) && mounted) setState(() => _unsent.remove(next));
    }
  }

  // Up to five images or PDFs of at most 10 MB each go with one message (FR-MSG-02).
  Future<void> _attach() async {
    final l = AppLocalizations.of(context);
    final res = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['jpg', 'jpeg', 'png', 'pdf'], allowMultiple: true, withData: true);
    final files = [for (final f in res?.files ?? const <PlatformFile>[]) if (f.bytes != null) f];
    if (files.isEmpty) return;
    if (files.length > 5) return _toast(l.chatTooManyFiles);
    for (final f in files) {
      if (contentTypeFor(f.name, allowPdf: true) == null) return _toast(l.uploadFailed);
      if (f.size > 10 * 1024 * 1024) return _toast(l.chatAttachTooBig);
    }
    setState(() => _sending = true);
    try {
      final keys = <String>[];
      for (final f in files) {
        final type = contentTypeFor(f.name, allowPdf: true)!;
        final r = await ref.read(dioProvider).post('/threads/${widget.threadId}/attachments/upload-url', data: {'contentType': type, 'sizeBytes': f.size});
        await uploadPresigned(upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: f.bytes!, filename: f.name, contentType: type);
        keys.add(r.data['key'] as String);
      }
      await _send(attachmentKeys: keys);
    } catch (_) {
      if (mounted) _toast(l.uploadFailed);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    ref.listen(chatEventsProvider, (_, next) {
      final e = next.valueOrNull;
      if (e == null || e['threadId'] != widget.threadId) return;
      if (e['read'] == true) {
        // The other person opened the conversation: everything I sent is now read (FR-MSG-04).
        setState(() {
          for (final m in _messages) {
            if (m['mine'] == true) m['status'] = 'READ';
          }
        });
        return;
      }
      if (e['typing'] == true) {
        setState(() => _peerTyping = true);
        _typingTimer?.cancel();
        _typingTimer = Timer(const Duration(seconds: 4), () {
          if (mounted) setState(() => _peerTyping = false);
        });
        return;
      }
      _peerTyping = false;
      _add(Map<String, dynamic>.from(e['message'] as Map));
      _markRead();
    });

    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(widget.title),
          if (_peerTyping) Text(l.chatTyping, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: AppColors.muted)),
        ]),
        actions: [
          PopupMenuButton<String>(
            onSelected: (v) => v == 'report' ? _report() : _toggleBlock(),
            itemBuilder: (_) => [
              PopupMenuItem(value: 'report', child: Text(l.chatReport)),
              PopupMenuItem(value: 'block', child: Text(_blockedByMe ? l.chatUnblock : l.chatBlock)),
            ],
          ),
        ],
      ),
      body: Column(children: [
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _failed
                  ? Center(child: TextButton(onPressed: _load, child: Text(l.retry)))
                  : ListView.builder(
                      controller: _scroll,
                      reverse: true,
                      padding: const EdgeInsets.all(12),
                      itemCount: _messages.length,
                      itemBuilder: (_, i) => _Bubble(
                        key: ValueKey(_messages[i]['id']),
                        m: _messages[i],
                        onReport: _messages[i]['mine'] == true ? null : () => _report(message: _messages[i]),
                        onTranslate: _messages[i]['mine'] == true || ((_messages[i]['body'] as String?) ?? '').isEmpty ? null : () => _translate(_messages[i]),
                      ),
                    ),
        ),
        if (_unsent.isNotEmpty)
          Material(
            color: AppColors.orangeTint,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              child: Row(children: [
                const Icon(Icons.schedule_send_outlined, size: 18),
                const SizedBox(width: 8),
                Expanded(child: Text(l.chatWaitingToSend(_unsent.length), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600))),
                TextButton(onPressed: _flushUnsent, child: Text(l.retry)),
              ]),
            ),
          ),
        Container(
          decoration: const BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: AppColors.border))),
          child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            child: (_blockedByMe || _blockedByThem)
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Text(_blockedByMe ? l.blockedByMe : l.blockedByThem, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted)),
                  )
                : Row(children: [
              IconButton(onPressed: _sending ? null : _attach, icon: const Icon(Icons.attach_file), style: IconButton.styleFrom(side: const BorderSide(color: AppColors.field, width: 1.5))),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: _input,
                  minLines: 1,
                  maxLines: 4,
                  maxLength: 2000,
                  onChanged: _onTyped,
                  buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
                  textInputAction: TextInputAction.newline,
                  decoration: InputDecoration(hintText: l.typeMessage),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(onPressed: _sending ? null : () => _send(), style: FilledButton.styleFrom(minimumSize: const Size(64, 48)), child: Text(l.sendMessage)),
            ]),
          ),
        ),
        ),
      ]),
    );
  }
}

class _Bubble extends StatefulWidget {
  const _Bubble({super.key, required this.m, this.onReport, this.onTranslate});
  final Json m;

  /// Long-press on the other person's message offers to report it.
  final VoidCallback? onReport;

  /// Translates the other person's message; null for your own messages and for pictures without text.
  final Future<String?> Function()? onTranslate;

  @override
  State<_Bubble> createState() => _BubbleState();
}

class _BubbleState extends State<_Bubble> {
  String? _translated;
  bool _busy = false;

  Future<void> _translate() async {
    setState(() => _busy = true);
    final text = await widget.onTranslate!();
    if (!mounted) return;
    setState(() {
      _translated = text;
      _busy = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final m = widget.m;
    final mine = m['mine'] == true;
    final files = [for (final a in (m['attachments'] as List?) ?? const []) Map<String, dynamic>.from(a as Map)];
    final url = files.isEmpty ? m['attachmentUrl'] as String? : null; // older messages carry a single picture
    final body = m['body'] as String;
    return GestureDetector(onLongPress: widget.onReport, child: Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 3),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
        // Own messages in jade with a square bottom-right corner, theirs white with a hairline and a square bottom-left.
        decoration: BoxDecoration(
          color: mine ? AppColors.primary : Colors.white,
          border: mine ? null : Border.all(color: AppColors.border),
          borderRadius: BorderRadius.only(topLeft: const Radius.circular(16), topRight: const Radius.circular(16), bottomLeft: Radius.circular(mine ? 16 : 4), bottomRight: Radius.circular(mine ? 4 : 16)),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (url != null) ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(url, width: 200, fit: BoxFit.cover)),
          for (final f in files)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: f['kind'] == 'pdf'
                  ? InkWell(
                      onTap: () => launchUrl(Uri.parse(f['url'] as String), mode: LaunchMode.externalApplication),
                      child: Container(
                        width: 200,
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(color: mine ? Colors.white24 : AppColors.infoTint, borderRadius: BorderRadius.circular(8)),
                        child: Row(children: [
                          Icon(Icons.picture_as_pdf_outlined, color: mine ? Colors.white : AppColors.info),
                          const SizedBox(width: 8),
                          Flexible(child: Text(l.chatPdf, style: TextStyle(fontWeight: FontWeight.w600, color: mine ? Colors.white : AppColors.text))),
                        ]),
                      ),
                    )
                  : ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(f['url'] as String, width: 200, fit: BoxFit.cover)),
            ),
          if (body.isNotEmpty) Padding(padding: EdgeInsets.only(top: url != null || files.isNotEmpty ? 6 : 0), child: Text(body, style: TextStyle(fontSize: 15, height: 1.4, color: mine ? Colors.white : AppColors.text))),
          if (mine && m['status'] != null)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Row(mainAxisSize: MainAxisSize.min, mainAxisAlignment: MainAxisAlignment.end, children: [
                Icon(m['status'] == 'SENT' ? Icons.check : Icons.done_all, size: 14, color: m['status'] == 'READ' ? const Color(0xFF9FE8FF) : Colors.white70),
                const SizedBox(width: 4),
                Text(m['status'] == 'READ' ? l.msgRead : m['status'] == 'DELIVERED' ? l.msgDelivered : l.msgSent, style: const TextStyle(fontSize: 11, color: Colors.white70)),
              ]),
            ),
          if (mine && m['flagged'] == true)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(l.chatContactFlag, style: const TextStyle(fontSize: 12, height: 1.3, color: Color(0xFFFFE2B8))),
            ),
          if (_translated != null)
            Container(
              margin: const EdgeInsets.only(top: 8),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: AppColors.infoTint, borderRadius: BorderRadius.circular(10)),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(l.translatedHeader, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.info)),
                const SizedBox(height: 2),
                Text(_translated!, style: const TextStyle(fontSize: 15, height: 1.4, color: AppColors.text)),
              ]),
            )
          else if (widget.onTranslate != null)
            Align(
              alignment: Alignment.centerLeft,
              child: InkWell(
                onTap: _busy ? null : _translate,
                child: Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: _busy
                      ? const SizedBox(height: 16, width: 16, child: CircularProgressIndicator(strokeWidth: 2))
                      : Text(l.translateMessage, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppColors.info)),
                ),
              ),
            ),
        ]),
      ),
    ));
  }
}

/// Asks why, and returns the reason (at least 5 characters). It owns its text controller so it is disposed only after the dialog has gone.
class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({required this.title});
  final String title;

  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(widget.title),
      content: TextField(
        controller: _reason,
        autofocus: true,
        minLines: 2,
        maxLines: 5,
        maxLength: 1000,
        onChanged: (_) => setState(() {}),
        decoration: InputDecoration(hintText: l.reportReasonHint),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(l.cancel)),
        TextButton(onPressed: _reason.text.trim().length < 5 ? null : () => Navigator.pop(context, _reason.text.trim()), child: Text(l.reportSend)),
      ],
    );
  }
}
