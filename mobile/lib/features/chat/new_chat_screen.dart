import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../requests/quote_actions.dart';
import '../requests/requests_repository.dart';
import 'chat_screen.dart';

/// Who can start a conversation from the Messages tab: a buyer (with a provider who quoted) and an agent or supplier
/// (with the buyer of a request sent to them). A conversation is always about one request, so both start by choosing it.
bool canStartChat(Role? role) => role != null && role != Role.logistics;

/// Start a conversation (design BA-14): choose a request, then, for a buyer, the provider who quoted it.
class NewChatScreen extends ConsumerWidget {
  const NewChatScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final buyer = ref.watch(authProvider).role?.isBuyer ?? true;
    final requests = buyer ? ref.watch(myRequestsProvider) : ref.watch(inboxProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l.startConversation)),
      body: requests.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(buyer ? myRequestsProvider : inboxProvider), child: Text(l.retry))),
        data: (list) => list.isEmpty
            ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(buyer ? l.newChatNoRequests : l.newChatNoInbox, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))))
            : ListView(padding: const EdgeInsets.all(16), children: [
                Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(l.newChatPickRequest, style: Theme.of(context).textTheme.labelMedium)),
                for (final r in list)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: PCard(
                      onTap: () => buyer ? _pickProvider(context, r) : _openWithBuyer(context, ref, r),
                      child: Text(r['title'] as String? ?? '', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16), maxLines: 2, overflow: TextOverflow.ellipsis),
                    ),
                  ),
              ]),
      ),
    );
  }

  void _pickProvider(BuildContext context, Map<String, dynamic> request) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => _ProviderPicker(requestId: request['id'] as String, title: request['title'] as String? ?? '')));
  }

  Future<void> _openWithBuyer(BuildContext context, WidgetRef ref, Map<String, dynamic> request) async {
    final l = AppLocalizations.of(context);
    final nav = Navigator.of(context);
    try {
      final r = await ref.read(dioProvider).post('/threads', data: {'requestId': request['id']});
      nav.pushReplacement(MaterialPageRoute(builder: (_) => ChatScreen(threadId: r.data['id'] as String, title: l.buyer)));
    } on DioException {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
    }
  }
}

class _ProviderPicker extends ConsumerWidget {
  const _ProviderPicker({required this.requestId, required this.title});
  final String requestId;
  final String title;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final quotes = ref.watch(requestQuotationsProvider(requestId));
    return Scaffold(
      appBar: AppBar(title: Text(title, overflow: TextOverflow.ellipsis)),
      body: quotes.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(requestQuotationsProvider(requestId)), child: Text(l.retry))),
        data: (list) {
          // One conversation per provider, even if they sent more than one version.
          final seen = <String>{};
          final providers = [for (final q in list) if (seen.add(q['providerId'] as String)) q];
          if (providers.isEmpty) {
            return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.newChatNoQuotes, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))));
          }
          return ListView(padding: const EdgeInsets.all(16), children: [
            Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(l.newChatPickProvider, style: Theme.of(context).textTheme.labelMedium)),
            for (final q in providers)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: PCard(
                  onTap: () => messageProvider(context, ref, requestId: requestId, q: q),
                  child: Text(q['providerName'] as String? ?? l.messages, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                ),
              ),
          ]);
        },
      ),
    );
  }
}
