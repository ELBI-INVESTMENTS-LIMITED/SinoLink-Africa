import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../l10n/app_localizations.dart';
import 'request_detail_screen.dart';
import 'request_wizard_screen.dart';
import 'requests_repository.dart';

String statusLabel(AppLocalizations l, String s) => switch (s) {
      'DRAFT' => l.statusDraft,
      'OPEN' => l.statusOpen,
      'ACCEPTED' => l.statusAccepted,
      'EXPIRED' => l.statusExpired,
      'CANCELLED' => l.statusCancelled,
      _ => s,
    };

/// Buyer home tab: their requests, newest first, with a button to start a new one.
class RequestListScreen extends ConsumerWidget {
  const RequestListScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final requests = ref.watch(myRequestsProvider);
    return Scaffold(
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RequestWizardScreen()));
          ref.invalidate(myRequestsProvider);
        },
        icon: const Icon(Icons.add),
        label: Text(l.newRequest),
      ),
      body: requests.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(myRequestsProvider), child: Text(l.retry))),
        data: (list) => list.isEmpty
            ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noRequests, textAlign: TextAlign.center)))
            : RefreshIndicator(
                onRefresh: () async => ref.invalidate(myRequestsProvider),
                child: ListView(padding: const EdgeInsets.only(bottom: 88), children: [
                  for (final r in list)
                    ListTile(
                      title: Text(r['title'] as String, maxLines: 1, overflow: TextOverflow.ellipsis),
                      subtitle: Text('${statusLabel(l, r['status'] as String)} · ${(r['_count']?['quotations'] ?? 0)} ${l.quotes}'),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () async {
                        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestDetailScreen(id: r['id'] as String)));
                        ref.invalidate(myRequestsProvider);
                      },
                    ),
                ]),
              ),
      ),
    );
  }
}
