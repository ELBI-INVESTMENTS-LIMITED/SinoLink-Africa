import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';
import 'catalogue_repository.dart';
import 'listing_detail_screen.dart';

/// Buyers browse published listings by category and keyword (FR-CAT-03, design BA-22).
class CatalogueScreen extends ConsumerStatefulWidget {
  const CatalogueScreen({super.key});

  @override
  ConsumerState<CatalogueScreen> createState() => _CatalogueScreenState();
}

class _CatalogueScreenState extends ConsumerState<CatalogueScreen> {
  final _search = TextEditingController();
  final List<Json> _items = [];
  String? _categoryId;
  int? _nextOffset;
  bool _loading = true;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load(reset: true);
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({bool reset = false}) async {
    setState(() {
      _loading = true;
      _failed = false;
      if (reset) {
        _items.clear();
        _nextOffset = null;
      }
    });
    try {
      final r = await ref.read(dioProvider).get('/catalogue', queryParameters: {
        if (_search.text.trim().isNotEmpty) 'q': _search.text.trim(),
        if (_categoryId != null) 'categoryId': _categoryId,
        'offset': reset ? 0 : (_nextOffset ?? 0),
      });
      final items = [for (final i in r.data['items'] as List) Map<String, dynamic>.from(i as Map)];
      if (mounted) {
        setState(() {
          _items.addAll(items);
          _nextOffset = (r.data['next_offset'] as num?)?.toInt();
        });
      }
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final categories = ref.watch(categoriesProvider).valueOrNull ?? const <Json>[];
    final currencies = ref.watch(currenciesProvider).valueOrNull;
    final topLevel = [for (final c in categories) if (c['parentId'] == null) c];

    return Scaffold(
      appBar: AppBar(title: Text(l.catalogueTitle)),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: TextField(
            controller: _search,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _load(reset: true),
            decoration: InputDecoration(hintText: l.catalogueSearchHint, prefixIcon: const Icon(Icons.search), suffixIcon: IconButton(icon: const Icon(Icons.arrow_forward), onPressed: () => _load(reset: true))),
          ),
        ),
        if (topLevel.isNotEmpty)
          SizedBox(
            height: 48,
            child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6), children: [
              Pill(label: l.catalogueAll, selected: _categoryId == null, onTap: () {
                setState(() => _categoryId = null);
                _load(reset: true);
              }),
              for (final c in topLevel) ...[
                const SizedBox(width: 8),
                Pill(label: c['nameEn'] as String, selected: _categoryId == c['id'], onTap: () {
                  setState(() => _categoryId = c['id'] as String);
                  _load(reset: true);
                }),
              ],
            ]),
          ),
        Expanded(
          child: _failed && _items.isEmpty
              ? Center(child: TextButton(onPressed: () => _load(reset: true), child: Text(l.catalogueLoadFailed)))
              : _items.isEmpty && !_loading
                  ? Center(child: Text(l.catalogueEmpty, style: const TextStyle(color: AppColors.muted)))
                  : ListView(padding: const EdgeInsets.all(16), children: [
                      for (final i in _items)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: _ListingCard(
                            item: i,
                            currencies: currencies,
                            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ListingDetailScreen(listingId: i['id'] as String))),
                          ),
                        ),
                      if (_loading) const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
                      if (!_loading && _nextOffset != null) OutlinedButton(onPressed: () => _load(), child: Text(l.catalogueMore)),
                    ]),
        ),
      ]),
    );
  }
}

class _ListingCard extends StatelessWidget {
  const _ListingCard({required this.item, required this.currencies, required this.onTap});
  final Json item;
  final List<Json>? currencies;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final cur = item['currency'] as String;
    final from = item['priceFromMinor'] as String?;
    final cover = item['coverUrl'] as String?;
    return PCard(
      onTap: onTap,
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(10),
          child: SizedBox(
            width: 84,
            height: 84,
            child: cover == null ? const ColoredBox(color: AppColors.tint, child: Icon(Icons.inventory_2_outlined, color: AppColors.muted)) : Image.network(cover, fit: BoxFit.cover),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(item['title'] as String, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis),
            const SizedBox(height: 4),
            if (from != null) Text(l.cataloguePriceFrom(formatMinor(from, cur, exponentFor(currencies, cur))), style: const TextStyle(fontWeight: FontWeight.w700, color: AppColors.primaryDark)),
            Text('${l.catalogueMoq('${item['minOrderQty']}')} · ${availabilityLabel(l, item['availability'] as String?)}', style: const TextStyle(fontSize: 13, color: AppColors.muted)),
            if ((item['supplierName'] as String?)?.isNotEmpty == true) Text(l.catalogueSoldBy(item['supplierName'] as String), style: const TextStyle(fontSize: 13, color: AppColors.muted)),
          ]),
        ),
      ]),
    );
  }
}
