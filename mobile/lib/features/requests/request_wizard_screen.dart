import 'dart:async' show unawaited;
import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/presigned_upload.dart';
import '../../core/auth/role.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/city_field.dart';
import '../profile/profile_repository.dart';
import 'request_facts.dart';
import '../../core/api/api_client.dart' show isOffline;
import 'requests_repository.dart';

const _maxImages = 5;
const _maxLinks = 3;
const _steps = 4;

/// A photo chosen on the phone. It is uploaded when the request is submitted, because it needs a request to attach to.
class StagedPhoto {
  StagedPhoto({required this.name, required this.bytes, required this.contentType});
  final String name;
  final Uint8List bytes;
  final String contentType;

  /// Set once the photo is stored, so a retry after a failed submit does not upload it twice.
  String? uploadedId;
}

/// Four short steps (design BA-06): what, how many and by when, where to, then review. Nothing is sent until the buyer
/// submits, so leaving costs nothing but what was typed.
class RequestWizardScreen extends ConsumerStatefulWidget {
  const RequestWizardScreen({super.key, this.listing, this.draft});

  /// A saved draft to carry on with (FR-REQ-10): the request as the server returned it. Saving updates that same draft.
  final Map<String, dynamic>? draft;

  /// A catalogue listing the buyer is starting from (FR-CAT-04). It pre-fills the form and links the request to it.
  final Map<String, dynamic>? listing;

  @override
  ConsumerState<RequestWizardScreen> createState() => _RequestWizardScreenState();
}

class _RequestWizardScreenState extends ConsumerState<RequestWizardScreen> {
  final _forms = List.generate(_steps - 1, (_) => GlobalKey<FormState>());
  final _title = TextEditingController();
  final _desc = TextEditingController();
  final _qty = TextEditingController(text: '1');
  final _budget = TextEditingController();
  final _city = TextEditingController();
  final _quality = TextEditingController();
  final _unitPrice = TextEditingController();
  final _packaging = TextEditingController();
  final _date = TextEditingController();
  final _links = List.generate(_maxLinks, (_) => TextEditingController());
  final List<StagedPhoto> _photos = [];
  String? _categoryId;
  int _linksShown = 1; // product link boxes on screen; the buyer adds more with a button
  String? _currency;
  String? _country;
  String? _terms;
  DateTime? _requiredBy;
  String? _id; // set once the draft exists on the server, so a retry updates it instead of creating another
  int _step = 0;
  bool _busy = false;
  Future<void>? _autosaving; // a quiet draft save that may still be running
  bool _autosaved = false;
  String? _message;
  bool _choiceMissing = false;
  String? _pendingBudgetMinor; // a draft's amounts are turned into text once the currency's decimals are known
  String? _pendingUnitMinor;

  bool get _isBusiness => ref.read(authProvider).role == Role.buyerBusiness;

  @override
  void initState() {
    super.initState();
    final listing = widget.listing;
    if (listing != null) {
      _title.text = listing['title'] as String;
      _qty.text = '${listing['minOrderQty'] ?? 1}';
      _categoryId = listing['categoryId'] as String?;
      _currency = listing['currency'] as String?;
    }
    final d = widget.draft;
    if (d != null) {
      _id = d['id'] as String?;
      _title.text = d['title'] as String? ?? '';
      _desc.text = d['description'] as String? ?? '';
      _qty.text = '${d['quantity'] ?? 1}';
      _categoryId = d['categoryId'] as String?;
      _currency = d['currency'] as String?;
      _country = d['destinationCountry'] as String?;
      _city.text = d['destinationCity'] as String? ?? '';
      final by = d['requiredBy'] as String?;
      if (by != null) {
        _requiredBy = DateTime.utc(int.parse(by.substring(0, 4)), int.parse(by.substring(5, 7)), int.parse(by.substring(8, 10)));
        _date.text = by.substring(0, 10);
      }
      _quality.text = d['qualityRequirements'] as String? ?? '';
      _packaging.text = d['packagingRequirements'] as String? ?? '';
      _terms = d['tradeTerms'] as String?;
      _pendingBudgetMinor = d['targetBudgetMinor']?.toString();
      _pendingUnitMinor = d['targetUnitPriceMinor']?.toString();
      final links = [for (final x in (d['links'] as List?) ?? const []) (x as Map)['url'] as String];
      for (var i = 0; i < links.length && i < _maxLinks; i++) {
        _links[i].text = links[i];
      }
      _linksShown = links.isEmpty ? 1 : links.length.clamp(1, _maxLinks);
    }
  }

  /// Whole minor units to the plain number a person types ("125000" with 2 decimals is "1250.00").
  static String _asMajor(String minor, int exponent) {
    if (exponent == 0) return minor;
    final padded = minor.padLeft(exponent + 1, '0');
    return '${padded.substring(0, padded.length - exponent)}.${padded.substring(padded.length - exponent)}';
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The description needs the translated sentence, so it is filled in once the locale is available.
    final listing = widget.listing;
    if (listing != null && _desc.text.isEmpty) {
      _desc.text = AppLocalizations.of(context).requestFromListing(listing['title'] as String, (listing['supplierName'] as String?) ?? '');
    }
  }

  @override
  void dispose() {
    for (final c in [_title, _desc, _qty, _budget, _city, _quality, _unitPrice, _packaging, _date, ..._links]) {
      c.dispose();
    }
    super.dispose();
  }

  String? _opt(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();
  String? get _requiredByText => _requiredBy?.toIso8601String().substring(0, 10);
  // A link typed without http(s) ("www.shop.com/item") is given https://, because the server accepts web addresses only.
  List<String> get _linkValues => [
        for (final c in _links)
          if (c.text.trim().isNotEmpty) c.text.trim().contains('://') ? c.text.trim() : 'https://${c.text.trim()}',
      ];
  bool get _dirty => _title.text.isNotEmpty || _desc.text.isNotEmpty || _photos.isNotEmpty || _budget.text.isNotEmpty;

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: _requiredBy ?? now.add(const Duration(days: 30)), firstDate: now, lastDate: now.add(const Duration(days: 365 * 3)));
    if (d != null) {
      setState(() => _requiredBy = DateTime.utc(d.year, d.month, d.day));
      _date.text = _requiredByText!;
    }
  }

  Future<void> _addPhoto() async {
    final l = AppLocalizations.of(context);
    if (_photos.length >= _maxImages) return setState(() => _message = l.photoLimit);
    final res = await FilePicker.pickFiles(type: FileType.image, withData: true);
    final f = res?.files.single;
    if (f == null || f.bytes == null) return;
    final type = contentTypeFor(f.name);
    if (type == null || f.size > 5 * 1024 * 1024) return setState(() => _message = l.uploadFailed);
    setState(() {
      _message = null;
      _photos.add(StagedPhoto(name: f.name, bytes: f.bytes!, contentType: type));
    });
  }

  /// "Draft saved automatically": when the buyer reaches the review step everything the server needs is known, so the
  /// form is stored as a draft without asking. A failure is ignored; Submit and Save as draft still work and say why.
  Future<void> _autosave() {
    return _autosaving ??= () async {
      try {
        final body = _body();
        if (body == null) return;
        final dio = ref.read(dioProvider);
        final r = _id == null ? await dio.post('/requests', data: body) : await dio.put('/requests/$_id', data: body);
        _id = r.data['id'] as String;
        ref.invalidate(myRequestsProvider);
        if (mounted) setState(() => _autosaved = true);
      } catch (_) {
        // Quiet by design.
      } finally {
        _autosaving = null;
      }
    }();
  }

  /// Saves the form as a draft the buyer can come back to (FR-REQ-10): created or updated, photos attached, never published.
  Future<void> _saveDraft() async {
    final l = AppLocalizations.of(context);
    await _autosaving; // never two creates at once
    final body = _body();
    if (body == null) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final dio = ref.read(dioProvider);
      final r = _id == null ? await dio.post('/requests', data: body) : await dio.put('/requests/$_id', data: body);
      _id = r.data['id'] as String;
      await _uploadPhotos(dio);
      ref.invalidate(myRequestsProvider);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.draftSaved)));
      Navigator.of(context).pop(false);
    } on DioException catch (e) {
      if (isOffline(e) && _id == null) return _keepOffline(body);
      if (mounted) setState(() => _message = _failure(l, e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// No connection (NFR-USA-02): keep the new request on the phone; it is saved as a draft when the phone is back online.
  Future<void> _keepOffline(Map<String, dynamic> body) async {
    final l = AppLocalizations.of(context);
    await ref.read(offlineQueueProvider).addRequestDraft(body);
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.draftKeptOffline)));
    Navigator.of(context).pop(false);
  }

  /// What the server needs for the draft. Null (with the problem shown) when an amount cannot be read.
  Map<String, dynamic>? _body() {
    final l = AppLocalizations.of(context);
    final exp = exponentFor(ref.read(currenciesProvider).value, _currency!);
    final budget = _opt(_budget) == null ? null : parseMajor(_budget.text, exp);
    final unit = _isBusiness && _opt(_unitPrice) != null ? parseMajor(_unitPrice.text, exp) : null;
    if ((_opt(_budget) != null && budget == null) || (_isBusiness && _opt(_unitPrice) != null && unit == null)) {
      setState(() => _message = l.invalidAmount);
      return null;
    }
    return {
      'title': _title.text.trim(),
      'description': _desc.text.trim(),
      if (_categoryId != null) 'categoryId': _categoryId,
      if (widget.listing != null) 'listingId': widget.listing!['id'],
      'quantity': int.parse(_qty.text.trim()),
      if (budget != null) 'targetBudgetMinor': budget,
      'currency': _currency,
      'destinationCountry': _country,
      if (_opt(_city) != null) 'destinationCity': _opt(_city),
      if (_requiredByText != null) 'requiredBy': _requiredByText,
      if (_isBusiness) ...{
        if (_opt(_quality) != null) 'qualityRequirements': _opt(_quality),
        if (unit != null) 'targetUnitPriceMinor': unit,
        if (_opt(_packaging) != null) 'packagingRequirements': _opt(_packaging),
        if (_terms != null) 'tradeTerms': _terms,
      },
      'links': _linkValues,
    };
  }

  Future<void> _uploadPhotos(Dio dio) async {
    for (final p in _photos.where((p) => p.uploadedId == null)) {
      final r = await dio.post('/requests/$_id/images/upload-url', data: {'contentType': p.contentType, 'sizeBytes': p.bytes.length});
      await uploadPresigned(upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: p.bytes, filename: p.name, contentType: p.contentType);
      final done = await dio.post('/requests/$_id/images', data: {'key': r.data['key']});
      p.uploadedId = done.data['id'] as String;
    }
  }

  /// Says what the server refused (e.g. an unsupported currency), with the status when there is no message, so the
  /// buyer and support can act on it.
  String _failure(AppLocalizations l, DioException e) {
    final data = e.response?.data;
    final detail = (data is Map && data['error'] is Map) ? (data['error'] as Map)['message'] as String? : null;
    final status = e.response?.statusCode;
    // A server fault carries a reference; quoting it lets support find the exact entry in the server log.
    final ref = (data is Map && data['error'] is Map) ? (data['error'] as Map)['correlation_id'] as String? : null;
    final base = detail != null ? '${l.submitFailed} ($detail)' : (status != null ? '${l.submitFailed} ($status)' : l.submitFailed);
    return (status != null && status >= 500 && ref != null) ? '$base Ref ${ref.substring(0, ref.length < 8 ? ref.length : 8)}' : base;
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    await _autosaving; // never two creates at once
    final body = _body();
    if (body == null) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      final dio = ref.read(dioProvider);
      final r = _id == null ? await dio.post('/requests', data: body) : await dio.put('/requests/$_id', data: body);
      _id = r.data['id'] as String;
      await _uploadPhotos(dio);
      await dio.post('/requests/$_id/publish', options: idempotent());
      ref.read(requestSubmittedBannerProvider.notifier).state = true;
      ref.invalidate(myRequestsProvider);
      if (mounted) Navigator.of(context).pop(true);
    } on DioException catch (e) {
      if (isOffline(e) && _id == null) return _keepOffline(body);
      if (mounted) setState(() => _message = _failure(l, e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _next() {
    setState(() {
      _message = null;
      _choiceMissing = false;
    });
    if (_step < _steps - 1 && !_forms[_step].currentState!.validate()) return;
    if (_step == 1 && _currency == null) return setState(() => _choiceMissing = true);
    if (_step == 2 && _country == null) return setState(() => _choiceMissing = true);
    if (_step == _steps - 1) return unawaited(_submit());
    if (_step == _steps - 2) unawaited(_autosave());
    setState(() => _step++);
  }

  void _back() => setState(() {
        _message = null;
        _step--;
      });

  Future<bool> _confirmLeave() async {
    if (!_dirty || _id != null) return true;
    final l = AppLocalizations.of(context);
    return await showDialog<bool>(
          context: context,
          builder: (c) => AlertDialog(
            title: Text(l.leaveWizardTitle),
            content: Text(l.leaveWizardBody),
            actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(l.stay)), TextButton(onPressed: () => Navigator.pop(c, true), child: Text(l.leave))],
          ),
        ) ??
        false;
  }

  Widget _heading(String text) => Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(text, style: displayStyle(24)));

  Widget _error(String text) => Padding(padding: const EdgeInsets.only(top: 6), child: Text(text, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600)));

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final categories = ref.watch(categoriesProvider).valueOrNull ?? const <Json>[];
    final countries = ref.watch(countriesProvider).valueOrNull ?? const <Json>[];
    final currencies = ref.watch(currenciesProvider).valueOrNull ?? const <Json>[];
    final zh = Localizations.localeOf(context).languageCode == 'zh';
    // A new request starts in the buyer's preferred currency (FR-PRF-09), if they set one and it is on offer.
    final preferred = ref.watch(profileProvider).valueOrNull?['preferredCurrency'] as String?;
    if (_currency == null && widget.draft == null && preferred != null && currencies.any((c) => c['code'] == preferred)) _currency = preferred;
    if (_currency != null && currencies.isNotEmpty && (_pendingBudgetMinor != null || _pendingUnitMinor != null)) {
      final exp = exponentFor(currencies, _currency!);
      if (_pendingBudgetMinor != null) _budget.text = _asMajor(_pendingBudgetMinor!, exp);
      if (_pendingUnitMinor != null) _unitPrice.text = _asMajor(_pendingUnitMinor!, exp);
      _pendingBudgetMinor = null;
      _pendingUnitMinor = null;
    }
    String categoryName(Json c) => (zh ? c['nameZh'] : c['nameEn']) as String? ?? c['nameEn'] as String;
    String? chosenCategory() {
      for (final c in categories) {
        if (c['id'] == _categoryId) return categoryName(c);
      }
      return null;
    }

    String? chosenCountry() {
      for (final c in countries) {
        if (c['code'] == _country) return c['name'] as String;
      }
      return _country;
    }

    final steps = <Widget>[
      // 1. What do you need?
      Form(
        key: _forms[0],
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _heading(l.stepWhatNeed),
          const SizedBox(height: 8),
          LabeledField(label: l.productName, controller: _title, maxLength: 120, validator: (v) => (v ?? '').trim().length < 3 ? l.required : null),
          const SizedBox(height: 6),
          LabeledField(label: l.describeNeed, controller: _desc, maxLines: 4, maxLength: 4000, validator: (v) => (v ?? '').trim().length < 10 ? l.tooShort : null),
          if (categories.isNotEmpty) ...[
            const SizedBox(height: 6),
            DropdownButtonFormField<String>(
              initialValue: categories.any((c) => c['id'] == _categoryId) ? _categoryId : null,
              isExpanded: true,
              decoration: InputDecoration(labelText: l.categoryLabel),
              items: [
                for (final c in categories) DropdownMenuItem(value: c['id'] as String, child: Text(categoryName(c), overflow: TextOverflow.ellipsis)),
              ],
              onChanged: (v) => setState(() => _categoryId = v),
            ),
          ],
          const SizedBox(height: 16),
          _DashedBox(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const Icon(Icons.photo_outlined, color: AppColors.text2),
                const SizedBox(width: 12),
                Expanded(child: Text(l.addPhotoPrompt, style: const TextStyle(fontSize: 15, height: 1.35))),
              ]),
              if (_photos.isNotEmpty) ...[
                const SizedBox(height: 12),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final p in _photos)
                    Stack(clipBehavior: Clip.none, children: [
                      ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.memory(p.bytes, width: 72, height: 72, fit: BoxFit.cover)),
                      Positioned(
                        top: -10,
                        right: -10,
                        child: IconButton(icon: const Icon(Icons.cancel, color: AppColors.text2), tooltip: l.cancel, onPressed: () => setState(() => _photos.remove(p))),
                      ),
                    ]),
                ]),
              ],
              const SizedBox(height: 10),
              OutlinedButton.icon(onPressed: _busy || _photos.length >= _maxImages ? null : _addPhoto, icon: const Icon(Icons.add_a_photo_outlined), label: Text(l.addPhoto), style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44))),
            ]),
          ),
          const SizedBox(height: 16),
          Text(l.productLinksOptional, style: Theme.of(context).textTheme.labelMedium),
          const SizedBox(height: 8),
          for (var i = 0; i < _linksShown; i++) ...[
            TextFormField(controller: _links[i], keyboardType: TextInputType.url, decoration: InputDecoration(hintText: '${l.productLink} ${i + 1}')),
            const SizedBox(height: 8),
          ],
          if (_linksShown < _maxLinks)
            Align(alignment: AlignmentDirectional.centerStart, child: TextButton.icon(onPressed: () => setState(() => _linksShown++), icon: const Icon(Icons.add), label: Text(l.addAnotherLink))),
        ]),
      ),
      // 2. How many, and by when?
      Form(
        key: _forms[1],
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _heading(l.stepHowMany),
          const SizedBox(height: 8),
          LabeledField(label: l.quantity, controller: _qty, keyboardType: TextInputType.number, validator: (v) => (int.tryParse((v ?? '').trim()) ?? 0) < 1 ? l.required : null),
          const SizedBox(height: 14),
          PickDropdown<String>(
            label: l.currency,
            value: _currency,
            items: [for (final c in currencies) (c['code'] as String, currencyLabel(c))],
            onChanged: (v) => setState(() {
              _currency = v;
              _choiceMissing = false;
            }),
          ),
          if (_choiceMissing && _currency == null) _error(l.chooseCurrency),
          const SizedBox(height: 14),
          LabeledField(label: l.targetBudget, controller: _budget, keyboardType: const TextInputType.numberWithOptions(decimal: true)),
          const SizedBox(height: 14),
          LabeledField(
            label: l.neededByLabel,
            controller: _date,
            readOnly: true,
            onTap: _pickDate,
            suffixIcon: _requiredBy == null ? const Icon(Icons.calendar_today_outlined) : IconButton(
                    icon: const Icon(Icons.clear),
                    onPressed: () => setState(() {
                      _requiredBy = null;
                      _date.clear();
                    }),
                  ),
          ),
          if (_isBusiness) ...[
            const SizedBox(height: 24),
            Text(l.bulkOrderDetails, style: Theme.of(context).textTheme.titleSmall),
            const SizedBox(height: 10),
            LabeledField(label: l.targetUnitPrice, controller: _unitPrice, keyboardType: const TextInputType.numberWithOptions(decimal: true)),
            const SizedBox(height: 14),
            Text(l.preferredTradeTerms, style: Theme.of(context).textTheme.labelMedium),
            const SizedBox(height: 8),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final t in tradeTerms) Pill(label: t, selected: _terms == t, onTap: () => setState(() => _terms = _terms == t ? null : t)),
            ]),
            const SizedBox(height: 14),
            LabeledField(label: l.qualityRequirements, controller: _quality, maxLines: 3, maxLength: 2000),
            const SizedBox(height: 6),
            LabeledField(label: l.packagingRequirements, controller: _packaging, maxLines: 2, maxLength: 1000),
          ],
        ]),
      ),
      // 3. Where should it go?
      Form(
        key: _forms[2],
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _heading(l.stepWhere),
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(
            initialValue: countries.any((c) => c['code'] == _country) ? _country : null,
            isExpanded: true,
            decoration: InputDecoration(labelText: l.deliverTo),
            items: [for (final c in countries) DropdownMenuItem(value: c['code'] as String, child: Text(c['name'] as String, overflow: TextOverflow.ellipsis))],
            onChanged: (v) => setState(() {
              _country = v;
              _choiceMissing = false;
            }),
          ),
          if (_choiceMissing && _country == null) _error(l.chooseDestination),
          const SizedBox(height: 14),
          CityField(countryCode: _country, controller: _city, label: l.destinationCity),
        ]),
      ),
      // 4. Review and submit
      Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _heading(l.stepReview),
        const SizedBox(height: 8),
        PCard(
          child: Column(children: [
            _ReviewRow(l.productName, _title.text.trim()),
            if (chosenCategory() != null) _ReviewRow(l.categoryLabel, chosenCategory()!),
            _ReviewRow(l.quantity, _qty.text.trim()),
            if (_opt(_budget) != null) _ReviewRow(l.reviewTarget, '${_currency ?? ''} ${_budget.text.trim()}', mono: true),
            if (_requiredByText != null) _ReviewRow(l.neededByLabel, _requiredByText!),
            _ReviewRow(l.deliverTo, [if (_opt(_city) != null) _opt(_city)!, if (chosenCountry() != null) chosenCountry()!].join(', ')),
            if (_isBusiness && _opt(_unitPrice) != null) _ReviewRow(l.targetUnitPrice, '${_currency ?? ''} ${_unitPrice.text.trim()}', mono: true),
            if (_isBusiness && _terms != null) _ReviewRow(l.preferredTradeTerms, _terms!),
            _ReviewRow('${l.photos} · ${l.links}', '${_photos.length} · ${_linkValues.length}'),
          ]),
        ),
        const SizedBox(height: 12),
        Text(l.requestPrivacyNote, style: const TextStyle(fontSize: 14, height: 1.45, color: AppColors.text2)),
        if (_autosaved) Padding(padding: const EdgeInsets.only(top: 8), child: Text(l.draftAutosaved, style: const TextStyle(fontSize: 13, color: AppColors.muted))),
      ]),
    ];

    final last = _step == _steps - 1;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (await _confirmLeave() && context.mounted) Navigator.of(context).pop();
      },
      child: Scaffold(
        appBar: AppBar(
          title: Text(l.newRequest),
          actions: [Padding(padding: const EdgeInsets.only(right: 16), child: Center(child: Text(l.stepOf(_step + 1), style: const TextStyle(fontSize: 14, color: AppColors.muted, fontWeight: FontWeight.w600))))],
        ),
        body: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: Row(children: [
              for (var i = 0; i < _steps; i++) Expanded(child: Container(margin: EdgeInsets.only(right: i == _steps - 1 ? 0 : 6), height: 6, decoration: BoxDecoration(color: i <= _step ? AppColors.primary : AppColors.border, borderRadius: BorderRadius.circular(3)))),
            ]),
          ),
          Expanded(child: SingleChildScrollView(padding: const EdgeInsets.all(16), child: steps[_step])),
          Container(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
            decoration: const BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: AppColors.border))),
            child: SafeArea(
              top: false,
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                if (_message != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(_message!, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600))),
                if (last) ...[
                  OutlinedButton(onPressed: _busy ? null : _saveDraft, style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)), child: Text(l.saveDraft)),
                  const SizedBox(height: 8),
                ],
                Row(children: [
                  if (_step > 0) ...[Expanded(child: OutlinedButton(onPressed: _busy ? null : _back, child: Text(l.back))), const SizedBox(width: 10)],
                  Expanded(flex: 2, child: FilledButton(onPressed: _busy ? null : _next, child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(last ? l.submitRequest : l.next))),
                ]),
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}

class _ReviewRow extends StatelessWidget {
  const _ReviewRow(this.label, this.value, {this.mono = false});
  final String label;
  final String value;
  final bool mono;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          Text(label, style: const TextStyle(color: AppColors.muted)),
          const SizedBox(width: 16),
          Flexible(child: Text(value, textAlign: TextAlign.end, style: mono ? monoStyle(size: 14) : const TextStyle(fontWeight: FontWeight.w700))),
        ]),
      );
}

/// The dashed drop area from the design.
class _DashedBox extends StatelessWidget {
  const _DashedBox({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => CustomPaint(
        painter: _DashedBorder(),
        child: Container(padding: const EdgeInsets.all(16), decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(14)), child: child),
      );
}

class _DashedBorder extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5
      ..color = AppColors.field;
    final path = Path()..addRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(14)));
    for (final m in path.computeMetrics()) {
      for (double d = 0; d < m.length; d += 10) {
        canvas.drawPath(m.extractPath(d, (d + 5).clamp(0, m.length)), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_DashedBorder old) => false;
}
