import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../l10n/app_localizations.dart';
import '../requests/requests_repository.dart';
import 'chat_screen.dart';
import 'chat_socket.dart';

/// Conversation list. New messages pushed over the socket refresh it.
class ThreadsScreen extends ConsumerWidget {
  const ThreadsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    ref.listen(chatEventsProvider, (_, __) => ref.invalidate(threadsProvider));
    final threads = ref.watch(threadsProvider);
    return threads.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(threadsProvider), child: Text(l.retry))),
      data: (list) => list.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noConversations, textAlign: TextAlign.center)))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(threadsProvider),
              child: ListView(children: [
                for (final t in list)
                  ListTile(
                    title: Text(t['peerName'] as String? ?? t['requestTitle'] as String? ?? l.messages, maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: Text(
                      t['lastMessage'] == null ? (t['requestTitle'] as String? ?? '') : '${t['lastMessage']['mine'] == true ? '${l.you}: ' : ''}${t['lastMessage']['body']}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: (t['unread'] as int) > 0 ? CircleAvatar(radius: 12, child: Text('${t['unread']}', style: const TextStyle(fontSize: 12))) : null,
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(
                        builder: (_) => ChatScreen(threadId: t['id'] as String, title: t['peerName'] as String? ?? l.messages),
                      ));
                      ref.invalidate(threadsProvider);
                    },
                  ),
              ]),
            ),
    );
  }
}
