import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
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
  // FR-MSG-06: who has blocked whom in this conversation.
  bool _blockedByMe = false;
  bool _blockedByThem = false;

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

  Future<void> _send({String? attachmentKey}) async {
    final l = AppLocalizations.of(context);
    final text = _input.text.trim();
    if (text.isEmpty && attachmentKey == null) return;
    setState(() => _sending = true);
    try {
      final r = await ref.read(dioProvider).post(
            '/threads/${widget.threadId}/messages',
            data: {'body': text, if (attachmentKey != null) 'attachmentKey': attachmentKey},
            options: idempotent(),
          );
      _input.clear();
      _add(Map<String, dynamic>.from(r.data as Map));
    } on DioException {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.messageFailed)));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _attach() async {
    final l = AppLocalizations.of(context);
    final res = await FilePicker.pickFiles(type: FileType.image, withData: true);
    final f = res?.files.single;
    if (f == null || f.bytes == null) return;
    final type = contentTypeFor(f.name);
    if (type == null || f.size > 10 * 1024 * 1024) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(type == null ? l.uploadFailed : l.chatAttachTooBig)));
      return;
    }
    setState(() => _sending = true);
    try {
      final r = await ref.read(dioProvider).post('/threads/${widget.threadId}/attachments/upload-url', data: {'contentType': type, 'sizeBytes': f.size});
      await uploadPresigned(upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: f.bytes!, filename: f.name, contentType: type);
      await _send(attachmentKey: r.data['key'] as String);
    } catch (_) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.uploadFailed)));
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
      _add(Map<String, dynamic>.from(e['message'] as Map));
      _markRead();
    });

    return Scaffold(
      appBar: AppBar(
        title: Text(widget.title),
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
                  maxLength: 4000,
                  buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
                  textInputAction: TextInputAction.newline,
                  decoration: InputDecoration(hintText: l.typeMessage),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(onPressed: _sending ? null : _send, style: FilledButton.styleFrom(minimumSize: const Size(64, 48)), child: Text(l.sendMessage)),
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
    final url = m['attachmentUrl'] as String?;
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
          if (body.isNotEmpty) Padding(padding: EdgeInsets.only(top: url != null ? 6 : 0), child: Text(body, style: TextStyle(fontSize: 15, height: 1.4, color: mine ? Colors.white : AppColors.text))),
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
