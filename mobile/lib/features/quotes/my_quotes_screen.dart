import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../requests/requests_repository.dart';

String _quoteStatus(AppLocalizations l, String s) => switch (s) {
      'SUBMITTED' => l.quoteSubmitted,
      'ACCEPTED' => l.statusAccepted,
      'REJECTED' => l.quoteRejected,
      'WITHDRAWN' => l.quoteWithdrawn,
      'EXPIRED' => l.statusExpired,
      _ => s,
    };

/// Provider "Quotes" tab: every quotation they have sent and where it stands.
class MyQuotesScreen extends ConsumerWidget {
  const MyQuotesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final quotes = ref.watch(myQuotationsProvider);
    final currencies = ref.watch(currenciesProvider).value;
    return quotes.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(myQuotationsProvider), child: Text(l.retry))),
      data: (list) => list.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noQuotesSent, textAlign: TextAlign.center)))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(myQuotationsProvider),
              child: ListView(children: [
                for (final q in list)
                  ListTile(
                    title: Text(q['request']['title'] as String, maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: Text(() {
                      final v = (q['versions'] as List).isEmpty ? null : q['versions'][0] as Map;
                      final total = v == null ? '' : formatMinor('${v['totalMinor']}', v['currency'] as String, exponentFor(currencies, v['currency'] as String));
                      return '${_quoteStatus(l, q['status'] as String)} · v${q['currentVersion']} · $total';
                    }()),
                    trailing: q['status'] == 'SUBMITTED'
                        ? TextButton(
                            onPressed: () async {
                              try {
                                await ref.read(dioProvider).post('/quotations/${q['id']}/withdraw');
                                ref.invalidate(myQuotationsProvider);
                              } on DioException {
                                if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
                              }
                            },
                            child: Text(l.withdraw),
                          )
                        : null,
                  ),
              ]),
            ),
    );
  }
}
