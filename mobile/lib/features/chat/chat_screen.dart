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

  @override
  void initState() {
    super.initState();
    _load();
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
    if (type == null || f.size > 5 * 1024 * 1024) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.uploadFailed)));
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
      appBar: AppBar(title: Text(widget.title)),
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
                      itemBuilder: (_, i) => _Bubble(m: _messages[i]),
                    ),
        ),
        Container(
          decoration: const BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: AppColors.border))),
          child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            child: Row(children: [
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

class _Bubble extends StatelessWidget {
  const _Bubble({required this.m});
  final Json m;

  @override
  Widget build(BuildContext context) {
    final mine = m['mine'] == true;
    final url = m['attachmentUrl'] as String?;
    final body = m['body'] as String;
    return Align(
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
        ]),
      ),
    );
  }
}
