import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../chat/chat_screen.dart';
import '../requests/request_facts.dart';
import '../requests/requests_repository.dart';
import 'quote_form_screen.dart';

/// Provider home tab: requests routed to this provider (FR-REQ inbox).
class InboxScreen extends ConsumerWidget {
  const InboxScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final inbox = ref.watch(inboxProvider);
    return inbox.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(inboxProvider), child: Text(l.retry))),
      data: (list) => list.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.inboxEmpty, textAlign: TextAlign.center)))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(inboxProvider),
              child: ListView(children: [
                for (final i in list)
                  ListTile(
                    leading: Icon(i['viewedAt'] == null ? Icons.mark_email_unread_outlined : Icons.drafts_outlined),
                    title: Text(i['request']['title'] as String, maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: Text('${l.quantity}: ${i['request']['quantity']} · ${i['request']['destinationCountry']}'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => InboxDetailScreen(requestId: i['requestId'] as String)));
                      ref.invalidate(inboxProvider);
                    },
                  ),
              ]),
            ),
    );
  }
}

class InboxDetailScreen extends ConsumerWidget {
  const InboxDetailScreen({super.key, required this.requestId});
  final String requestId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final item = ref.watch(inboxItemProvider(requestId));
    final currencies = ref.watch(currenciesProvider).value;

    Future<void> decline() async {
      final ok = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: Text(l.declineRequest),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: Text(l.cancel)),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(l.declineRequest)),
          ],
        ),
      );
      if (ok != true) return;
      try {
        await ref.read(dioProvider).post('/inbox/$requestId/decline');
        if (context.mounted) Navigator.of(context).pop();
      } on DioException {
        if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
      }
    }

    Future<void> message() async {
      try {
        final r = await ref.read(dioProvider).post('/threads', data: {'requestId': requestId});
        if (context.mounted) {
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(threadId: r.data['id'] as String, title: l.buyer)));
        }
      } on DioException {
        if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(l.requestDetails)),
      body: item.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(inboxItemProvider(requestId)), child: Text(l.retry))),
        data: (r) {
          final budget = r['targetBudgetMinor'];
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(r['title'] as String, style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            Text(r['description'] as String),
            const SizedBox(height: 8),
            Text('${l.quantity}: ${r['quantity']} · ${r['destinationCountry']}'),
            if (budget != null)
              Text('${l.targetBudget}: ${formatMinor('$budget', r['currency'] as String, exponentFor(currencies, r['currency'] as String))}'),
            RequestFacts(request: r, currencies: currencies),
            for (final link in r['links'] as List) Text(link['url'] as String, style: const TextStyle(decoration: TextDecoration.underline)),
            if ((r['images'] as List).isNotEmpty) ...[
              const SizedBox(height: 12),
              SizedBox(
                height: 84,
                child: ListView(scrollDirection: Axis.horizontal, children: [
                  for (final i in r['images'] as List)
                    Padding(padding: const EdgeInsets.only(right: 8), child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(i['url'] as String, width: 84, height: 84, fit: BoxFit.cover))),
                ]),
              ),
            ],
            const SizedBox(height: 20),
            FilledButton(
              onPressed: () async {
                await Navigator.of(context).push(MaterialPageRoute(builder: (_) => QuoteFormScreen(request: r)));
                ref.invalidate(myQuotationsProvider);
              },
              child: Text(l.sendQuotation),
            ),
            OutlinedButton.icon(onPressed: message, icon: const Icon(Icons.chat_bubble_outline), label: Text(l.message)),
            TextButton(onPressed: decline, child: Text(l.declineRequest)),
          ]);
        },
      ),
    );
  }
}
