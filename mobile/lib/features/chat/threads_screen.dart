import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../requests/requests_repository.dart';
import 'new_chat_screen.dart';
import 'chat_screen.dart';
import 'chat_socket.dart';

/// Conversation list (design BA-14): one card per conversation, a jade count for unread messages.
/// New messages pushed over the socket refresh it.
class ThreadsScreen extends ConsumerWidget {
  const ThreadsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    ref.listen(chatEventsProvider, (_, next) {
      if (next.valueOrNull?['typing'] != true) ref.invalidate(threadsProvider);
    });
    final threads = ref.watch(threadsProvider);
    // A conversation is about one request, so it starts from a request: the button leads there.
    final start = canStartChat(ref.watch(authProvider).role)
        ? Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: OutlinedButton.icon(
              onPressed: () async {
                await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NewChatScreen()));
                ref.invalidate(threadsProvider);
              },
              icon: const Icon(Icons.add_comment_outlined),
              label: Text(l.startConversation),
            ),
          )
        : const SizedBox.shrink();
    return threads.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(threadsProvider), child: Text(l.retry))),
      data: (list) => list.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text(l.noConversations, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted)),
              const SizedBox(height: 6),
              Text(l.noConversationsHint, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted, fontSize: 13)),
              const SizedBox(height: 16),
              start,
            ])))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(threadsProvider),
              child: ListView(padding: const EdgeInsets.all(16), children: [
                start,
                for (final t in list) ...[
                  PCard(
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(
                        builder: (_) => ChatScreen(threadId: t['id'] as String, title: t['peerName'] as String? ?? l.messages),
                      ));
                      ref.invalidate(threadsProvider);
                    },
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Expanded(
                          child: Text(t['peerName'] as String? ?? t['requestTitle'] as String? ?? l.messages, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16), maxLines: 1, overflow: TextOverflow.ellipsis),
                        ),
                        if ((t['unread'] as int) > 0)
                          Container(
                            constraints: const BoxConstraints(minWidth: 22),
                            height: 22,
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            alignment: Alignment.center,
                            decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(11)),
                            child: Text('${t['unread']}', style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w700)),
                          ),
                      ]),
                      const SizedBox(height: 4),
                      Text(
                        t['lastMessage'] == null ? (t['requestTitle'] as String? ?? '') : '${t['lastMessage']['mine'] == true ? '${l.you}: ' : ''}${t['lastMessage']['body']}',
                        style: const TextStyle(fontSize: 14, color: AppColors.muted),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ]),
                  ),
                  const SizedBox(height: 12),
                ],
              ]),
            ),
    );
  }
}
