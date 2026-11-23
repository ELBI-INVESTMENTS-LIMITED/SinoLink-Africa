import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../profile/profile_repository.dart' show Json;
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

enum RequestFilter { all, open, closed }

/// Open covers drafts and requests still collecting quotations; closed is everything that has ended.
bool matchesFilter(Json r, RequestFilter f) {
  final open = r['status'] == 'DRAFT' || r['status'] == 'OPEN';
  return switch (f) { RequestFilter.all => true, RequestFilter.open => open, RequestFilter.closed => !open };
}

int quoteCount(Json r) => ((r['_count'] as Map?)?['quotations'] as num?)?.toInt() ?? 0;

/// The status chip on a request card (design BA-07): quotes waiting stand out, then sourcing, draft and closed.
(String, Tone) requestChip(AppLocalizations l, Json r) {
  final status = r['status'] as String;
  return switch (status) {
    'OPEN' => quoteCount(r) > 0 ? (l.quoteCountChip(quoteCount(r)), Tone.warn) : r['stage'] == 'SUBMITTED' ? (l.submittedChip, Tone.info) : (l.sourcingChip, Tone.info),
    'DRAFT' => (l.statusDraft, Tone.mute),
    'ACCEPTED' => (l.statusAccepted, Tone.ok),
    _ => (l.closedChip, Tone.mute),
  };
}

/// "200 units · Kampala · by 30 Nov", then what is still missing: the quotes that have not arrived yet.
String requestMeta(AppLocalizations l, Json r, {String locale = 'en'}) {
  final status = r['status'] as String;
  final place = ((r['destinationCity'] as String?)?.trim().isNotEmpty == true ? r['destinationCity'] : r['destinationCountry']) as String?;
  final by = r['requiredBy'] as String?;
  final parts = [
    l.unitsCount((r['quantity'] as num).toInt()),
    if (place != null && place.isNotEmpty) place,
    if (by != null) l.neededByShort(DateFormat('d MMM', locale).format(DateTime.parse(by))),
    if (status == 'OPEN' && quoteCount(r) == 0) l.noQuotesMeta,
    if (status == 'DRAFT') l.draftNotSubmitted,
  ];
  return parts.join(' · ');
}

/// My requests (design BA-07): filter chips, then one card per request, newest first.
class RequestListScreen extends ConsumerStatefulWidget {
  const RequestListScreen({super.key});

  @override
  ConsumerState<RequestListScreen> createState() => _RequestListScreenState();
}

class _RequestListScreenState extends ConsumerState<RequestListScreen> {
  RequestFilter _filter = RequestFilter.all;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final requests = ref.watch(myRequestsProvider);
    final submitted = ref.watch(requestSubmittedBannerProvider);
    final locale = Localizations.localeOf(context).languageCode;

    Future<void> newRequest() async {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RequestWizardScreen()));
      ref.invalidate(myRequestsProvider);
    }

    return requests.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(myRequestsProvider), child: Text(l.retry))),
      data: (all) {
        if (all.isEmpty && !submitted) {
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                Text(l.noRequestsYet, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted)),
                const SizedBox(height: 16),
                FilledButton(onPressed: newRequest, child: Text(l.newRequest)),
              ]),
            ),
          );
        }
        final list = [for (final r in all) if (matchesFilter(r, _filter)) r];
        return RefreshIndicator(
          onRefresh: () async => ref.invalidate(myRequestsProvider),
          child: ListView(padding: const EdgeInsets.all(16), physics: const AlwaysScrollableScrollPhysics(), children: [
            if (submitted) ...[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                decoration: BoxDecoration(color: AppColors.tint, borderRadius: BorderRadius.circular(12)),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Text.rich(TextSpan(style: const TextStyle(fontSize: 15, height: 1.4, color: AppColors.primaryDark), children: [
                      TextSpan(text: '${l.requestSubmittedTitle} ', style: const TextStyle(fontWeight: FontWeight.w700)),
                      TextSpan(text: l.requestSubmittedBody),
                    ])),
                  ),
                  InkWell(onTap: () => ref.read(requestSubmittedBannerProvider.notifier).state = false, child: const Padding(padding: EdgeInsets.all(2), child: Icon(Icons.close, size: 18, color: AppColors.primaryDark))),
                ]),
              ),
              const SizedBox(height: 14),
            ],
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final (f, label) in [(RequestFilter.all, l.filterAll), (RequestFilter.open, l.filterOpen), (RequestFilter.closed, l.filterClosed)])
                Pill(label: label, selected: _filter == f, onTap: () => setState(() => _filter = f)),
            ]),
            const SizedBox(height: 14),
            for (final r in list) ...[
              Builder(builder: (context) {
                final (chipLabel, tone) = requestChip(l, r);
                return PCard(
                  onTap: () async {
                    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestDetailScreen(id: r['id'] as String)));
                    ref.invalidate(myRequestsProvider);
                  },
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Expanded(child: Text(r['title'] as String, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis)),
                      const SizedBox(width: 8),
                      StatusChip(chipLabel, tone),
                    ]),
                    const SizedBox(height: 6),
                    Text(requestMeta(l, r, locale: locale), style: const TextStyle(fontSize: 14, color: AppColors.muted)),
                  ]),
                );
              }),
              const SizedBox(height: 12),
            ],
            if (list.isEmpty && all.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 24), child: Center(child: Text(l.noRequestsInFilter, style: const TextStyle(color: AppColors.muted)))),
          ]),
        );
      },
    );
  }
}
