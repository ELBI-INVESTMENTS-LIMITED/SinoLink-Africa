import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart' show Json;
import '../requests/requests_repository.dart';
import 'quote_form_screen.dart';

String _quoteStatus(AppLocalizations l, String s) => switch (s) {
      'SUBMITTED' => l.quoteSubmitted,
      'ACCEPTED' => l.statusAccepted,
      'REJECTED' => l.quoteRejected,
      'WITHDRAWN' => l.quoteWithdrawn,
      'EXPIRED' => l.statusExpired,
      _ => s,
    };

Tone quoteTone(String s) => switch (s) {
      'SUBMITTED' => Tone.info,
      'ACCEPTED' => Tone.ok,
      'REJECTED' => Tone.bad,
      _ => Tone.mute,
    };

/// What the buyer last wrote about this quotation, if it still matters: an open request for changes (only while the
/// quotation is open and the version is the one the buyer read), or the reason it was turned down.
({String kind, String comment})? buyerFeedback(Json q) {
  final list = q['feedback'] as List?;
  if (list == null || list.isEmpty) return null;
  final f = list.first as Map;
  final kind = f['kind'] as String;
  if (kind == 'REJECTION') return q['status'] == 'REJECTED' ? (kind: kind, comment: f['comment'] as String) : null;
  final open = q['status'] == 'SUBMITTED' && f['version'] == q['currentVersion'];
  return open ? (kind: kind, comment: f['comment'] as String) : null;
}

/// Provider "Quotes" tab: every quotation they have sent, where it stands, and what the buyer said about it.
class MyQuotesScreen extends ConsumerWidget {
  const MyQuotesScreen({super.key});

  Future<void> _revise(BuildContext context, WidgetRef ref, Json q) async {
    final l = AppLocalizations.of(context);
    try {
      final request = await ref.read(inboxItemProvider(q['request']['id'] as String).future);
      if (!context.mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => QuoteFormScreen(request: request)));
      ref.invalidate(myQuotationsProvider);
    } catch (_) {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
    }
  }

  Future<void> _withdraw(BuildContext context, WidgetRef ref, Json q) async {
    final l = AppLocalizations.of(context);
    try {
      await ref.read(dioProvider).post('/quotations/${q['id']}/withdraw');
      ref.invalidate(myQuotationsProvider);
    } on DioException {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final quotes = ref.watch(myQuotationsProvider);
    final currencies = ref.watch(currenciesProvider).value;
    return quotes.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(myQuotationsProvider), child: Text(l.retry))),
      data: (list) => list.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noQuotesSent, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(myQuotationsProvider),
              child: ListView(padding: const EdgeInsets.all(16), children: [
                for (final q in list) ...[
                  Builder(builder: (context) {
                    final v = (q['versions'] as List).isEmpty ? null : q['versions'][0] as Map;
                    final total = v == null ? '' : formatMinor('${v['totalMinor']}', v['currency'] as String, exponentFor(currencies, v['currency'] as String));
                    final feedback = buyerFeedback(q);
                    final status = q['status'] as String;
                    return PCard(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Expanded(child: Text(q['request']['title'] as String, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis)),
                          const SizedBox(width: 8),
                          StatusChip(_quoteStatus(l, status), quoteTone(status)),
                        ]),
                        const SizedBox(height: 4),
                        Text('v${q['currentVersion']} · $total', style: monoStyle(size: 13, color: AppColors.muted)),
                        if (feedback != null) ...[
                          const SizedBox(height: 10),
                          Banner12(feedback.kind == 'REJECTION' ? l.buyerDeclined(feedback.comment) : l.buyerAskedChanges(feedback.comment), tone: feedback.kind == 'REJECTION' ? Tone.bad : Tone.warn),
                        ],
                        if (status == 'SUBMITTED') ...[
                          const SizedBox(height: 12),
                          if (feedback?.kind == 'CHANGES_REQUESTED') ...[
                            FilledButton(onPressed: () => _revise(context, ref, q), style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(44)), child: Text(l.reviseQuotation)),
                            const SizedBox(height: 8),
                          ],
                          OutlinedButton(onPressed: () => _withdraw(context, ref, q), style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)), child: Text(l.withdraw)),
                        ],
                      ]),
                    );
                  }),
                  const SizedBox(height: 12),
                ],
              ]),
            ),
    );
  }
}
