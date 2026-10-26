import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/presigned_upload.dart';
import '../../core/auth/role.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import 'request_facts.dart';
import 'requests_repository.dart';

const _maxImages = 5;
const _maxLinks = 3;

/// Three steps: details, photos and links, then review and publish (FR-REQ).
/// The draft is saved when leaving step one, because photos need a request id to attach to.
class RequestWizardScreen extends ConsumerStatefulWidget {
  const RequestWizardScreen({super.key});

  @override
  ConsumerState<RequestWizardScreen> createState() => _RequestWizardScreenState();
}

class _RequestWizardScreenState extends ConsumerState<RequestWizardScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _desc = TextEditingController();
  final _qty = TextEditingController(text: '1');
  final _budget = TextEditingController();
  final _city = TextEditingController();
  final _quality = TextEditingController();
  final _unitPrice = TextEditingController();
  final _packaging = TextEditingController();
  final _links = List.generate(_maxLinks, (_) => TextEditingController());
  String? _currency;
  String? _country;
  String? _terms;
  DateTime? _requiredBy;
  String? _id;
  final List<Json> _images = [];
  int _step = 0;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in [_title, _desc, _qty, _budget, _city, _quality, _unitPrice, _packaging, ..._links]) {
      c.dispose();
    }
    super.dispose();
  }

  void _toast(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  // Business buyers sourcing in bulk give a few more details (FR-REQ-05); individuals never see these fields.
  bool get _isBusiness => ref.read(authProvider).role == Role.buyerBusiness;

  String? _opt(TextEditingController c) => c.text.trim().isEmpty ? null : c.text.trim();

  String? get _requiredByText => _requiredBy?.toIso8601String().substring(0, 10);

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: _requiredBy ?? now.add(const Duration(days: 30)), firstDate: now, lastDate: now.add(const Duration(days: 365 * 3)));
    if (d != null) setState(() => _requiredBy = DateTime.utc(d.year, d.month, d.day));
  }

  List<String> get _linkValues => [for (final c in _links) if (c.text.trim().isNotEmpty) c.text.trim()];

  Future<bool> _saveDraft() async {
    final l = AppLocalizations.of(context);
    final exp = exponentFor(ref.read(currenciesProvider).value, _currency!);
    final budget = _budget.text.trim().isEmpty ? null : parseMajor(_budget.text, exp);
    if (_budget.text.trim().isNotEmpty && budget == null) {
      _toast(l.invalidAmount);
      return false;
    }
    final unit = _opt(_unitPrice) == null ? null : parseMajor(_unitPrice.text, exp);
    if (_isBusiness && _opt(_unitPrice) != null && unit == null) {
      _toast(l.invalidAmount);
      return false;
    }
    final body = {
      'title': _title.text.trim(),
      'description': _desc.text.trim(),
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
    setState(() => _busy = true);
    try {
      final dio = ref.read(dioProvider);
      final r = _id == null ? await dio.post('/requests', data: body) : await dio.put('/requests/$_id', data: body);
      _id = r.data['id'] as String;
      return true;
    } on DioException {
      if (mounted) _toast(l.saveFailed);
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _addImage() async {
    final l = AppLocalizations.of(context);
    final res = await FilePicker.pickFiles(type: FileType.image, withData: true);
    final f = res?.files.single;
    if (f == null || f.bytes == null || _id == null) return;
    final type = contentTypeFor(f.name);
    if (type == null || f.size > 5 * 1024 * 1024) return _toast(l.uploadFailed);
    setState(() => _busy = true);
    try {
      final dio = ref.read(dioProvider);
      final r = await dio.post('/requests/$_id/images/upload-url', data: {'contentType': type, 'sizeBytes': f.size});
      await uploadPresigned(upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: f.bytes!, filename: f.name, contentType: type);
      final done = await dio.post('/requests/$_id/images', data: {'key': r.data['key']});
      setState(() => _images.add(Map<String, dynamic>.from(done.data as Map)));
    } catch (_) {
      if (mounted) _toast(l.uploadFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _removeImage(Json img) async {
    try {
      await ref.read(dioProvider).delete('/requests/$_id/images/${img['id']}');
      setState(() => _images.remove(img));
    } catch (_) {
      if (mounted) _toast(AppLocalizations.of(context).saveFailed);
    }
  }

  Future<void> _publish() async {
    final l = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      if (!await _saveDraft()) return;
      await ref.read(dioProvider).post('/requests/$_id/publish', options: idempotent());
      ref.invalidate(myRequestsProvider);
      if (mounted) {
        _toast(l.requestPublished);
        Navigator.of(context).pop();
      }
    } on DioException {
      if (mounted) _toast(l.saveFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _next() async {
    if (_step == 0) {
      if (!_form.currentState!.validate()) return;
      if (!await _saveDraft()) return;
    }
    if (_step < 2) setState(() => _step++);
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final countries = ref.watch(countriesProvider).value ?? <Json>[];
    final currencies = ref.watch(currenciesProvider).value ?? <Json>[];

    return Scaffold(
      appBar: AppBar(title: Text(l.newRequest)),
      body: Stepper(
        currentStep: _step,
        onStepTapped: (i) => setState(() {
          if (i <= _step || _id != null) _step = i;
        }),
        controlsBuilder: (context, d) => Padding(
          padding: const EdgeInsets.only(top: 16),
          child: Row(children: [
            if (_step < 2)
              FilledButton(onPressed: _busy ? null : _next, child: Text(l.next))
            else
              FilledButton(onPressed: _busy ? null : _publish, child: Text(l.publishRequest)),
            const SizedBox(width: 8),
            if (_step > 0) TextButton(onPressed: _busy ? null : () => setState(() => _step--), child: Text(l.back)),
          ]),
        ),
        steps: [
          Step(
            title: Text(l.requestDetails),
            isActive: _step >= 0,
            content: Form(
              key: _form,
              child: Column(children: [
                TextFormField(controller: _title, maxLength: 120, decoration: InputDecoration(labelText: l.requestTitle), validator: (v) => (v ?? '').trim().length < 3 ? l.required : null),
                TextFormField(controller: _desc, maxLines: 4, maxLength: 4000, decoration: InputDecoration(labelText: l.requestDescription), validator: (v) => (v ?? '').trim().length < 10 ? l.tooShort : null),
                TextFormField(
                  controller: _qty,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(labelText: l.quantity),
                  validator: (v) => (int.tryParse((v ?? '').trim()) ?? 0) < 1 ? l.required : null,
                ),
                DropdownButtonFormField<String>(
                  initialValue: _currency,
                  decoration: InputDecoration(labelText: l.currency),
                  items: [for (final c in currencies) DropdownMenuItem(value: c['code'] as String, child: Text('${c['code']} · ${c['name']}'))],
                  onChanged: (v) => setState(() => _currency = v),
                  validator: (v) => v == null ? l.required : null,
                ),
                TextFormField(controller: _budget, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.targetBudget)),
                DropdownButtonFormField<String>(
                  initialValue: _country,
                  decoration: InputDecoration(labelText: l.destinationCountry),
                  items: [for (final c in countries) DropdownMenuItem(value: c['code'] as String, child: Text(c['name'] as String))],
                  onChanged: (v) => setState(() => _country = v),
                  validator: (v) => v == null ? l.required : null,
                ),
                TextFormField(controller: _city, maxLength: 80, decoration: InputDecoration(labelText: l.destinationCity)),
                TextFormField(
                  readOnly: true,
                  controller: TextEditingController(text: _requiredByText ?? ''),
                  decoration: InputDecoration(
                    labelText: l.requiredByDate,
                    suffixIcon: _requiredBy == null ? const Icon(Icons.calendar_today_outlined) : IconButton(icon: const Icon(Icons.clear), onPressed: () => setState(() => _requiredBy = null)),
                  ),
                  onTap: _pickDate,
                ),
                if (_isBusiness) ...[
                  const SizedBox(height: 24),
                  Align(alignment: Alignment.centerLeft, child: Text(l.bulkOrderDetails, style: Theme.of(context).textTheme.titleSmall)),
                  TextFormField(controller: _unitPrice, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.targetUnitPrice)),
                  DropdownButtonFormField<String>(
                    initialValue: _terms,
                    decoration: InputDecoration(labelText: l.preferredTradeTerms),
                    items: [for (final t in tradeTerms) DropdownMenuItem(value: t, child: Text(t))],
                    onChanged: (v) => setState(() => _terms = v),
                  ),
                  TextFormField(controller: _quality, maxLines: 3, maxLength: 2000, decoration: InputDecoration(labelText: l.qualityRequirements)),
                  TextFormField(controller: _packaging, maxLines: 2, maxLength: 1000, decoration: InputDecoration(labelText: l.packagingRequirements)),
                ],
              ]),
            ),
          ),
          Step(
            title: Text(l.photosAndLinks),
            isActive: _step >= 1,
            content: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final img in _images)
                  Stack(children: [
                    ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(img['url'] as String, width: 80, height: 80, fit: BoxFit.cover)),
                    Positioned(top: -8, right: -8, child: IconButton(icon: const Icon(Icons.cancel), onPressed: () => _removeImage(img))),
                  ]),
                if (_images.length < _maxImages)
                  OutlinedButton.icon(onPressed: _busy ? null : _addImage, icon: const Icon(Icons.add_a_photo_outlined), label: Text(l.addPhoto)),
              ]),
              const SizedBox(height: 16),
              for (var i = 0; i < _maxLinks; i++)
                TextField(controller: _links[i], keyboardType: TextInputType.url, decoration: InputDecoration(labelText: '${l.productLink} ${i + 1}')),
            ]),
          ),
          Step(
            title: Text(l.reviewAndPublish),
            isActive: _step >= 2,
            content: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_title.text, style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 4),
              Text(_desc.text),
              const SizedBox(height: 8),
              Text('${l.quantity}: ${_qty.text} · ${_currency ?? ''} · ${_country ?? ''}'),
              if (_opt(_city) != null) Text('${l.destinationCity}: ${_opt(_city)}'),
              if (_requiredByText != null) Text('${l.requiredByDate}: $_requiredByText'),
              if (_isBusiness) ...[
                if (_opt(_unitPrice) != null) Text('${l.targetUnitPrice}: ${_unitPrice.text.trim()} ${_currency ?? ''}'),
                if (_terms != null) Text('${l.preferredTradeTerms}: $_terms'),
                if (_opt(_quality) != null) Text('${l.qualityRequirements}: ${_opt(_quality)}'),
                if (_opt(_packaging) != null) Text('${l.packagingRequirements}: ${_opt(_packaging)}'),
              ],
              Text('${_images.length} ${l.photos} · ${_linkValues.length} ${l.links}'),
              const SizedBox(height: 8),
              Text(l.publishHint),
            ]),
          ),
        ],
      ),
    );
  }
}
