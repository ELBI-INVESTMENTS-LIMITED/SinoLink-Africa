import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart' show errorCode;
import '../../core/api/presigned_upload.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';
import 'catalogue_repository.dart';

const _maxPhotos = 8;
const _availabilities = ['IN_STOCK', 'MADE_TO_ORDER', 'LIMITED'];

/// Creating and editing a listing, then sending it for review (FR-CAT-01, FR-CAT-05). A new listing is saved first so
/// its photographs have somewhere to attach; the form then stays open on the saved listing.
class ListingFormScreen extends ConsumerStatefulWidget {
  const ListingFormScreen({super.key, this.listing});
  final Map<String, dynamic>? listing;

  @override
  ConsumerState<ListingFormScreen> createState() => _ListingFormScreenState();
}

class _TierRow {
  _TierRow([String qty = '', String price = '']) : qty = TextEditingController(text: qty), price = TextEditingController(text: price);
  final TextEditingController qty;
  final TextEditingController price;
  void dispose() {
    qty.dispose();
    price.dispose();
  }
}

class _SpecRow {
  _SpecRow([String name = '', String value = '']) : name = TextEditingController(text: name), value = TextEditingController(text: value);
  final TextEditingController name;
  final TextEditingController value;
  void dispose() {
    name.dispose();
    value.dispose();
  }
}

class _ListingFormScreenState extends ConsumerState<ListingFormScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _desc = TextEditingController();
  final _moq = TextEditingController(text: '1');
  final List<_TierRow> _tiers = [];
  final List<_SpecRow> _specs = [];
  List<Map<String, dynamic>> _images = [];
  String? _id;
  String _status = 'DRAFT';
  String? _reason;
  String? _categoryId;
  String? _currency;
  String _availability = 'IN_STOCK';
  bool _busy = false;
  bool _loaded = false;

  bool get _editable => listingEditable(_status);

  @override
  void dispose() {
    for (final c in [_title, _desc, _moq]) {
      c.dispose();
    }
    for (final t in _tiers) {
      t.dispose();
    }
    for (final s in _specs) {
      s.dispose();
    }
    super.dispose();
  }

  void _toast(String text) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  /// Fills the form from a listing the server sent (the one passed in, or the one just saved).
  void _fill(Map<String, dynamic> d, List<Map<String, dynamic>>? currencies) {
    _id = d['id'] as String?;
    _status = d['status'] as String? ?? 'DRAFT';
    _reason = d['decisionReason'] as String?;
    _title.text = d['title'] as String? ?? '';
    _desc.text = d['description'] as String? ?? '';
    _moq.text = '${d['minOrderQty'] ?? 1}';
    _categoryId = d['categoryId'] as String?;
    _currency = d['currency'] as String?;
    _availability = d['availability'] as String? ?? 'IN_STOCK';
    final exp = _currency == null ? 2 : exponentFor(currencies, _currency!);
    for (final t in _tiers) {
      t.dispose();
    }
    for (final s in _specs) {
      s.dispose();
    }
    _tiers
      ..clear()
      ..addAll([for (final t in (d['priceTiers'] as List? ?? const [])) _TierRow('${(t as Map)['minQty']}', _majorText('${t['unitPriceMinor']}', exp))]);
    _specs
      ..clear()
      ..addAll([for (final s in (d['specifications'] as List? ?? const [])) _SpecRow('${(s as Map)['name']}', '${s['value']}')]);
    _images = [for (final i in (d['images'] as List? ?? const [])) Map<String, dynamic>.from(i as Map)];
  }

  /// 450 with exponent 2 -> "4.50", for showing an amount in an input.
  String _majorText(String minor, int exp) {
    if (exp == 0) return minor;
    final p = minor.padLeft(exp + 1, '0');
    return '${p.substring(0, p.length - exp)}.${p.substring(p.length - exp)}';
  }

  Map<String, dynamic>? _body() {
    final l = AppLocalizations.of(context);
    final exp = exponentFor(ref.read(currenciesProvider).value, _currency!);
    final tiers = <Map<String, dynamic>>[];
    for (final t in _tiers) {
      if (t.qty.text.trim().isEmpty && t.price.text.trim().isEmpty) continue;
      final minor = parseMajor(t.price.text, exp);
      final qty = int.tryParse(t.qty.text.trim());
      if (minor == null || qty == null || qty < 1) {
        _toast(l.invalidAmount);
        return null;
      }
      tiers.add({'minQty': qty, 'unitPriceMinor': minor});
    }
    return {
      'title': _title.text.trim(),
      'description': _desc.text.trim(),
      if (_categoryId != null) 'categoryId': _categoryId,
      'currency': _currency,
      'minOrderQty': int.parse(_moq.text.trim()),
      'availability': _availability,
      'priceTiers': tiers,
      'specifications': [
        for (final s in _specs)
          if (s.name.text.trim().isNotEmpty || s.value.text.trim().isNotEmpty) {'name': s.name.text.trim(), 'value': s.value.text.trim()},
      ],
    };
  }

  Future<bool> _save() async {
    final l = AppLocalizations.of(context);
    if (!_form.currentState!.validate() || _currency == null) {
      if (_currency == null) _toast(l.chooseCurrency);
      return false;
    }
    final body = _body();
    if (body == null) return false;
    try {
      final dio = ref.read(dioProvider);
      final r = _id == null ? await dio.post('/listings', data: body, options: idempotent()) : await dio.put('/listings/$_id', data: body);
      if (mounted) setState(() => _fill(Map<String, dynamic>.from(r.data as Map), ref.read(currenciesProvider).value));
      return true;
    } on DioException catch (e) {
      if (mounted) _toast(errorCode(e) == 'LISTING_LOCKED' ? l.listingLocked : l.listingFailed);
      return false;
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveOnly() => _run(() async {
        if (await _save() && mounted) _toast(AppLocalizations.of(context).listingSaved);
      });

  Future<void> _submit() => _run(() async {
        final l = AppLocalizations.of(context);
        if (!await _save()) return;
        try {
          final r = await ref.read(dioProvider).post('/listings/$_id/submit', options: idempotent());
          if (!mounted) return;
          setState(() => _fill(Map<String, dynamic>.from(r.data as Map), ref.read(currenciesProvider).value));
          _toast(l.listingSubmitted);
        } on DioException catch (e) {
          if (mounted) _toast(errorCode(e) == 'LISTING_INCOMPLETE' ? l.listingNeedPhoto : l.listingFailed);
        }
      });

  Future<void> _transition(String action) => _run(() async {
        final l = AppLocalizations.of(context);
        try {
          final r = await ref.read(dioProvider).post('/listings/$_id/$action', options: idempotent());
          if (mounted) setState(() => _fill(Map<String, dynamic>.from(r.data as Map), ref.read(currenciesProvider).value));
        } on DioException {
          if (mounted) _toast(l.listingFailed);
        }
      });

  Future<void> _addPhoto() => _run(() async {
        final l = AppLocalizations.of(context);
        // The listing has to exist before a photograph can be attached to it.
        if (_id == null && !await _save()) return;
        final res = await FilePicker.pickFiles(type: FileType.image, withData: true);
        final f = res?.files.single;
        if (f == null || f.bytes == null) return;
        final type = contentTypeFor(f.name);
        if (type == null || f.size > 5 * 1024 * 1024) {
          if (mounted) _toast(l.uploadFailed);
          return;
        }
        try {
          final dio = ref.read(dioProvider);
          final r = await dio.post('/listings/$_id/images/upload-url', data: {'contentType': type, 'sizeBytes': f.size});
          await uploadPresigned(upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: f.bytes!, filename: f.name, contentType: type);
          final done = await dio.post('/listings/$_id/images', data: {'key': r.data['key']});
          if (mounted) setState(() => _images = [..._images, Map<String, dynamic>.from(done.data as Map)]);
        } catch (_) {
          if (mounted) _toast(l.uploadFailed);
        }
      });

  Future<void> _removePhoto(String imageId) => _run(() async {
        try {
          await ref.read(dioProvider).delete('/listings/$_id/images/$imageId');
          if (mounted) setState(() => _images = [for (final i in _images) if (i['id'] != imageId) i]);
        } catch (_) {
          if (mounted) _toast(AppLocalizations.of(context).listingFailed);
        }
      });

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final categories = ref.watch(categoriesProvider).valueOrNull ?? const <Json>[];
    final currencies = ref.watch(currenciesProvider).valueOrNull ?? const <Json>[];
    if (!_loaded && widget.listing != null && currencies.isNotEmpty) {
      _loaded = true;
      _fill(widget.listing!, currencies);
    }
    final locked = !_editable;
    final saved = _id != null;

    return Scaffold(
      appBar: AppBar(title: Text(saved ? l.listingEdit : l.listingNew)),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(20), children: [
          if (saved) ...[
            Row(children: [StatusChip(listingStatusLabel(l, _status), listingTone(_status))]),
            if (_reason?.isNotEmpty == true && (_status == 'REJECTED' || _status == 'HIDDEN'))
              Padding(padding: const EdgeInsets.only(top: 8), child: Banner12(l.listingReason(_reason!), tone: Tone.warn)),
            const SizedBox(height: 12),
          ],
          TextFormField(
            controller: _title,
            enabled: !locked,
            maxLength: 120,
            decoration: InputDecoration(labelText: l.listingName),
            validator: (v) => (v ?? '').trim().length < 3 ? l.required : null,
          ),
          TextFormField(
            controller: _desc,
            enabled: !locked,
            minLines: 3,
            maxLines: 8,
            maxLength: 4000,
            decoration: InputDecoration(labelText: l.listingDescription),
            validator: (v) => (v ?? '').trim().length < 10 ? l.required : null,
          ),
          const SizedBox(height: 8),
          Text(l.listingCategory, style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final c in categories)
              Pill(label: c['nameEn'] as String, selected: _categoryId == c['id'], onTap: locked ? () {} : () => setState(() => _categoryId = _categoryId == c['id'] ? null : c['id'] as String)),
          ]),
          const SizedBox(height: 16),
          Text(l.listingCurrency, style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            for (final c in currencies) Pill(label: '${c['code']}', selected: _currency == c['code'], onTap: locked ? () {} : () => setState(() => _currency = c['code'] as String)),
          ]),
          const SizedBox(height: 8),
          TextFormField(
            controller: _moq,
            enabled: !locked,
            keyboardType: TextInputType.number,
            decoration: InputDecoration(labelText: l.listingMoq),
            validator: (v) => (int.tryParse((v ?? '').trim()) ?? 0) < 1 ? l.required : null,
          ),
          const SizedBox(height: 8),
          Text(l.listingAvailability, style: Theme.of(context).textTheme.labelLarge),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            for (final a in _availabilities) Pill(label: availabilityLabel(l, a), selected: _availability == a, onTap: locked ? () {} : () => setState(() => _availability = a)),
          ]),
          const SizedBox(height: 16),
          Eyebrow(l.listingTiers),
          for (final t in _tiers)
            Row(children: [
              Expanded(child: TextField(controller: t.qty, enabled: !locked, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: l.listingTierQty))),
              const SizedBox(width: 8),
              Expanded(child: TextField(controller: t.price, enabled: !locked, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.listingTierPrice))),
              IconButton(onPressed: locked ? null : () => setState(() => _tiers.remove(t)), icon: const Icon(Icons.close)),
            ]),
          if (!locked && _tiers.length < 5) TextButton.icon(onPressed: () => setState(() => _tiers.add(_TierRow())), icon: const Icon(Icons.add), label: Text(l.listingAddTier)),
          const SizedBox(height: 8),
          Eyebrow(l.listingSpecs),
          for (final s in _specs)
            Row(children: [
              Expanded(child: TextField(controller: s.name, enabled: !locked, decoration: InputDecoration(labelText: l.listingSpecName))),
              const SizedBox(width: 8),
              Expanded(child: TextField(controller: s.value, enabled: !locked, decoration: InputDecoration(labelText: l.listingSpecValue))),
              IconButton(onPressed: locked ? null : () => setState(() => _specs.remove(s)), icon: const Icon(Icons.close)),
            ]),
          if (!locked && _specs.length < 20) TextButton.icon(onPressed: () => setState(() => _specs.add(_SpecRow())), icon: const Icon(Icons.add), label: Text(l.listingAddSpec)),
          const SizedBox(height: 8),
          Eyebrow(l.listingPhotos),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final i in _images)
              Stack(children: [
                ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.network(i['url'] as String, width: 88, height: 88, fit: BoxFit.cover)),
                if (!locked)
                  Positioned(
                    right: 0,
                    top: 0,
                    child: InkWell(onTap: _busy ? null : () => _removePhoto(i['id'] as String), child: const CircleAvatar(radius: 12, backgroundColor: Colors.black54, child: Icon(Icons.close, size: 14, color: Colors.white))),
                  ),
              ]),
            if (!locked && _images.length < _maxPhotos)
              InkWell(
                onTap: _busy ? null : _addPhoto,
                child: Container(
                  width: 88,
                  height: 88,
                  decoration: BoxDecoration(border: Border.all(color: AppColors.border), borderRadius: BorderRadius.circular(10)),
                  child: const Icon(Icons.add_a_photo_outlined, color: AppColors.muted),
                ),
              ),
          ]),
          if (!locked) ...[
            const SizedBox(height: 24),
            OutlinedButton(onPressed: _busy ? null : _saveOnly, child: Text(l.listingSave)),
            const SizedBox(height: 10),
            FilledButton(onPressed: _busy ? null : _submit, child: Text(l.listingSubmit)),
          ],
          if (saved && _status == 'PUBLISHED') ...[
            const SizedBox(height: 24),
            OutlinedButton(onPressed: _busy ? null : () => _transition('hide'), child: Text(l.listingHide)),
          ],
          if (saved && _status == 'REJECTED') ...[
            const SizedBox(height: 24),
            FilledButton(onPressed: _busy ? null : () => _transition('revise'), child: Text(l.listingRevise)),
          ],
        ]),
      ),
    );
  }
}
