import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/auth/role.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../auth/register_screen.dart' show roleLabel;
import '../chat/chat_screen.dart';
import '../notifications/notifications_repository.dart';
import '../profile/profile_repository.dart' show Json, categoriesProvider, countriesProvider;
import '../requests/request_facts.dart';
import '../requests/requests_repository.dart';
import 'quote_form_screen.dart';

enum InboxFilter { all, unseen }

/// A request the provider has not opened yet is new.
bool isNewRequest(Json item) => item['viewedAt'] == null;

List<Json> filterInbox(List<Json> items, InboxFilter f) => [for (final i in items) if (f == InboxFilter.all || isNewRequest(i)) i];

/// "Buyer in Kampala" if the buyer named a city, else their country.
String buyerPlace(Json request) {
  final city = (request['destinationCity'] as String?)?.trim();
  return city != null && city.isNotEmpty ? city : request['destinationCountry'] as String;
}

/// Provider home (design PA-06): a dark header with the count of new requests, then the requests routed to this provider.
class InboxScreen extends ConsumerStatefulWidget {
  const InboxScreen({super.key, required this.role, required this.onOpenNotifications});
  final Role role;
  final VoidCallback onOpenNotifications;

  @override
  ConsumerState<InboxScreen> createState() => _InboxScreenState();
}

class _InboxScreenState extends ConsumerState<InboxScreen> {
  InboxFilter _filter = InboxFilter.all;

  // FR-REQ-09: narrow the inbox by category, destination, quantity and age. The server does the filtering.
  Future<void> _openFilters() async {
    final l = AppLocalizations.of(context);
    final current = ref.read(inboxFiltersProvider);
    String? category = current.categoryId;
    String? destination = current.destination;
    int? minQty = current.minQuantity;
    int? age = current.maxAgeDays;
    final zh = Localizations.localeOf(context).languageCode == 'zh';
    // The lists may not have loaded yet; wait for them so the options are never empty.
    final cats = await ref.read(categoriesProvider.future).catchError((_) => const <Json>[]);
    final countries = await ref.read(countriesProvider.future).catchError((_) => const <Json>[]);
    if (!mounted) return;
    final result = await showModalBottomSheet<InboxFilters>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: EdgeInsets.fromLTRB(16, 4, 16, 16 + MediaQuery.viewInsetsOf(ctx).bottom),
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l.inboxFilters, style: Theme.of(ctx).textTheme.titleMedium),
              const SizedBox(height: 12),
              PickDropdown<String>(
                label: l.inboxFilterCategory,
                value: category,
                items: [for (final c in cats) (c['id'] as String, (zh ? c['nameZh'] : c['nameEn']) as String? ?? c['nameEn'] as String)],
                onChanged: (v) => setSheet(() => category = v),
              ),
              const SizedBox(height: 12),
              PickDropdown<String>(
                label: l.inboxFilterDestination,
                value: destination,
                items: [for (final c in countries) if (c['code'] != 'CN') (c['code'] as String, c['name'] as String)],
                onChanged: (v) => setSheet(() => destination = v),
              ),
              const SizedBox(height: 12),
              PickDropdown<int>(
                label: l.inboxFilterQuantity,
                value: minQty,
                items: [for (final n in const [10, 100, 1000, 10000]) (n, l.inboxFilterQuantityAtLeast(n))],
                onChanged: (v) => setSheet(() => minQty = v),
              ),
              const SizedBox(height: 12),
              PickDropdown<int>(
                label: l.inboxFilterAge,
                value: age,
                items: [for (final d in const [1, 7, 30]) (d, l.inboxFilterAgeWithin(d))],
                onChanged: (v) => setSheet(() => age = v),
              ),
              const SizedBox(height: 16),
              Row(children: [
                Expanded(child: OutlinedButton(onPressed: () => Navigator.of(ctx).pop(const InboxFilters()), child: Text(l.inboxFilterClear))),
                const SizedBox(width: 12),
                Expanded(child: FilledButton(onPressed: () => Navigator.of(ctx).pop(InboxFilters(categoryId: category, destination: destination, minQuantity: minQty, maxAgeDays: age)), child: Text(l.inboxFilterApply))),
              ]),
            ]),
          ),
        ),
      ),
    );
    if (result != null) ref.read(inboxFiltersProvider.notifier).state = result;
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final inbox = ref.watch(inboxProvider);
    final filters = ref.watch(inboxFiltersProvider);
    final currencies = ref.watch(currenciesProvider).value;
    final unread = ref.watch(unreadCountProvider).valueOrNull ?? 0;
    final newCount = inbox.valueOrNull?.where(isNewRequest).length ?? 0;
    final locale = Localizations.localeOf(context).languageCode;

    return Column(children: [
      Container(
        width: double.infinity,
        color: AppColors.dark,
        padding: EdgeInsets.fromLTRB(20, MediaQuery.paddingOf(context).top + 18, 12, 20),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(roleLabel(l, widget.role).toUpperCase(), style: const TextStyle(fontSize: 13, letterSpacing: 1.3, color: AppColors.amber, fontWeight: FontWeight.w700)),
              const SizedBox(height: 6),
              Text(l.tabInbox, style: displayStyle(26, color: Colors.white)),
              const SizedBox(height: 6),
              Text(l.inboxSubtitle(newCount), style: const TextStyle(fontSize: 15, color: Color(0xFFD5E8E1))),
            ]),
          ),
          IconButton(
            tooltip: l.notifications,
            onPressed: widget.onOpenNotifications,
            icon: Badge(isLabelVisible: unread > 0, backgroundColor: AppColors.amber, textColor: AppColors.text, label: Text(unread > 99 ? '99+' : '$unread'), child: const Icon(Icons.notifications_outlined, color: Colors.white, size: 26)),
          ),
        ]),
      ),
      Expanded(
        child: inbox.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(inboxProvider), child: Text(l.retry))),
          data: (all) {
            if (all.isEmpty && filters.isEmpty) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.inboxEmpty, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))));
            final list = filterInbox(all, _filter);
            return RefreshIndicator(
              onRefresh: () async => ref.invalidate(inboxProvider),
              child: ListView(padding: const EdgeInsets.all(16), physics: const AlwaysScrollableScrollPhysics(), children: [
                Wrap(spacing: 8, runSpacing: 8, children: [
                  Pill(label: l.filterAll, selected: _filter == InboxFilter.all, onTap: () => setState(() => _filter = InboxFilter.all)),
                  Pill(label: l.filterNew, selected: _filter == InboxFilter.unseen, onTap: () => setState(() => _filter = InboxFilter.unseen)),
                  Pill(label: filters.isEmpty ? l.inboxFilters : l.inboxFiltersCount(filters.count), selected: !filters.isEmpty, onTap: _openFilters),
                ]),
                const SizedBox(height: 14),
                if (list.isEmpty) Padding(padding: const EdgeInsets.all(24), child: Text(l.inboxFilterNone, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))),
                for (final i in list) ...[
                  Builder(builder: (context) {
                    final r = Map<String, dynamic>.from(i['request'] as Map);
                    final fresh = isNewRequest(i);
                    final budget = r['targetBudgetMinor'];
                    final by = r['requiredBy'] as String?;
                    return PCard(
                      borderColor: fresh ? AppColors.amber : AppColors.border,
                      borderWidth: fresh ? 1.5 : 1,
                      onTap: () async {
                        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => InboxDetailScreen(requestId: i['requestId'] as String)));
                        ref.invalidate(inboxProvider);
                      },
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Expanded(child: Text(r['title'] as String, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis)),
                          if (r['buyerVerified'] == true) ...[const SizedBox(width: 8), StatusChip(l.verifiedBuyer, Tone.ok)],
                          if (fresh) ...[const SizedBox(width: 8), StatusChip(l.newChip, Tone.warn)],
                        ]),
                        const SizedBox(height: 6),
                        Text(
                          [
                            l.unitsCount((r['quantity'] as num).toInt()),
                            l.buyerInCountry(buyerPlace(r)),
                            if (by != null) l.neededByShort(DateFormat('d MMM', locale).format(DateTime.parse(by))),
                          ].join(' · '),
                          style: const TextStyle(fontSize: 14, color: AppColors.text2),
                        ),
                        if (budget != null) ...[
                          const SizedBox(height: 4),
                          Text(l.targetAmount(formatMinor('$budget', r['currency'] as String, exponentFor(currencies, r['currency'] as String))), style: monoStyle(size: 13, color: AppColors.muted)),
                        ],
                      ]),
                    );
                  }),
                  const SizedBox(height: 12),
                ],
              ]),
            );
          },
        ),
      ),
    ]);
  }
}

/// One routed request in full (design PA-07): enough to decide, with the buyer's contact details kept private.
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
            FilledButton(onPressed: () => Navigator.pop(c, true), style: FilledButton.styleFrom(backgroundColor: AppColors.error), child: Text(l.declineRequest)),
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

    Widget row(String label, Widget value) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            Text(label, style: const TextStyle(color: AppColors.muted)),
            const SizedBox(width: 16),
            Flexible(child: value),
          ]),
        );

    return Scaffold(
      appBar: AppBar(title: Text(l.detailsTitle)),
      body: item.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(inboxItemProvider(requestId)), child: Text(l.retry))),
        data: (r) {
          final budget = r['targetBudgetMinor'];
          final by = r['requiredBy'] as String?;
          final images = [for (final i in r['images'] as List) (i as Map)['url'] as String];
          final links = [for (final x in r['links'] as List) (x as Map)['url'] as String];
          return ListView(padding: const EdgeInsets.all(16), children: [
            PCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text(r['title'] as String, style: displayStyle(22)),
                const SizedBox(height: 8),
                row(l.quantity, Text('${r['quantity']}', style: const TextStyle(fontWeight: FontWeight.w700), textAlign: TextAlign.end)),
                if (budget != null) row(l.reviewTarget, Text(formatMinor('$budget', r['currency'] as String, exponentFor(currencies, r['currency'] as String)), style: monoStyle(size: 14, weight: FontWeight.w700), textAlign: TextAlign.end)),
                row(l.buyerInLabel, Text(buyerPlace(Map<String, dynamic>.from(r)), style: const TextStyle(fontWeight: FontWeight.w700), textAlign: TextAlign.end)),
                if (r['buyerVerified'] == true) row(l.buyer, StatusChip(l.verifiedBuyer, Tone.ok)),
                if (by != null) row(l.neededByLabel, Text(by.substring(0, 10), style: const TextStyle(fontWeight: FontWeight.w700), textAlign: TextAlign.end)),
              ]),
            ),
            const SizedBox(height: 12),
            PCard(child: Text(r['description'] as String)),
            RequestFacts(request: r, currencies: currencies, hideLocationAndDate: true),
            if (images.isNotEmpty) ...[
              const SizedBox(height: 12),
              GridView.count(
                crossAxisCount: 3,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 8,
                crossAxisSpacing: 8,
                children: [for (final url in images) ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.network(url, fit: BoxFit.cover))],
              ),
            ],
            for (final link in links) Padding(padding: const EdgeInsets.only(top: 8), child: Text(link, style: const TextStyle(decoration: TextDecoration.underline, color: AppColors.info))),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: () async {
                await Navigator.of(context).push(MaterialPageRoute(builder: (_) => QuoteFormScreen(request: r)));
                ref.invalidate(myQuotationsProvider);
              },
              child: Text(l.makeQuotation),
            ),
            const SizedBox(height: 10),
            OutlinedButton(onPressed: message, child: Text('${l.message} · ${l.buyer}')),
            const SizedBox(height: 6),
            TextButton(onPressed: decline, style: TextButton.styleFrom(foregroundColor: AppColors.error), child: Text(l.declineRequest)),
          ]);
        },
      ),
    );
  }
}
