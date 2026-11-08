import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart' show errorCode;
import '../../core/api/presigned_upload.dart';
import '../../core/auth/role.dart';
import '../../l10n/app_localizations.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../auth/auth_controller.dart';
import '../logistics/logistics_repository.dart' show countryName;
import '../orders/shipment_section.dart' show shipmentModeLabel;
import 'profile_repository.dart';

/// The tax number is optional; when given it is 4 to 30 letters, digits, spaces, dashes, dots or slashes (as the API checks).
bool validTaxId(String v) =>
    RegExp(r'^[A-Za-z0-9][A-Za-z0-9 \-/.]{3,29}$').hasMatch(v);

/// Languages a user can say they speak. Names are stored as written here.
const spokenLanguages = ['English', 'Chinese (Mandarin)', 'Swahili', 'French', 'Arabic', 'Portuguese', 'Luganda', 'Kinyarwanda', 'Amharic', 'Hausa', 'Yoruba', 'Zulu', 'Afrikaans', 'Spanish'];

/// Used both for first-run onboarding (`onboarding: true`, no back button) and for later edits.
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key, required this.role, this.onboarding = false});
  final Role role;
  final bool onboarding;

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _business = TextEditingController();
  final _taxId = TextEditingController();
  final _licence = TextEditingController();
  final _city = TextEditingController();
  final _bio = TextEditingController();
  final _languages = <String>{};
  final _contact = TextEditingController();
  final _transit = TextEditingController();
  // Logistics partners (FR-PRF-05): lanes as "CN-KE", and the ways they move goods.
  final _lanes = <String>[];
  final _deliveryCountries = <String>[];
  final _modes = <String>{};
  final _categories = <String>{};
  String? _country;
  String _availability = 'AVAILABLE';
  String _locale = 'en';
  String? _avatarUrl;
  bool _busy = false;
  bool _loaded = false;

  @override
  void dispose() {
    for (final c in [
      _name,
      _business,
      _taxId,
      _licence,
      _city,
      _bio,
      _contact,
      _transit,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  void _fill(Json? p) {
    if (_loaded || p == null) return;
    _loaded = true;
    _name.text = p['displayName'] ?? '';
    _business.text = p['businessName'] ?? '';
    _taxId.text = p['taxId'] ?? '';
    _licence.text = p['licenceReference'] ?? '';
    _city.text = p['city'] ?? '';
    _bio.text = p['bio'] ?? '';
    _languages
      ..clear()
      ..addAll([for (final x in (p['languages'] as List?) ?? const []) x as String]);
    _contact.text = p['contactPerson'] ?? '';
    _transit.text = p['transitTimes'] ?? '';
    _lanes
      ..clear()
      ..addAll([
        for (final x in (p['serviceLanes'] as List?) ?? const []) x as String
      ]);
    _deliveryCountries
      ..clear()
      ..addAll([
        for (final x in (p['deliveryCountries'] as List?) ?? const [])
          (x as String).trim().toUpperCase()
      ]);
    _modes
      ..clear()
      ..addAll([
        for (final x in (p['transportModes'] as List?) ?? const []) x as String
      ]);
    _categories
      ..clear()
      ..addAll([
        for (final x in (p['categories'] as List?) ?? const [])
          (x as Map)['id'] as String
      ]);
    _country = p['countryCode'] as String?;
    _availability = p['availability'] as String? ?? 'AVAILABLE';
    _locale = p['locale'] as String? ?? 'en';
    _avatarUrl = p['avatarUrl'] as String?;
  }

  void _toast(String msg) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));

  String? _opt(TextEditingController c) =>
      c.text.trim().isEmpty ? null : c.text.trim();

  // FR-PRF-02: an individual becomes a business (asking for the business name) or back, until a first order exists.
  Future<void> _switchBuyerType() async {
    final l = AppLocalizations.of(context);
    final toBusiness = widget.role == Role.buyerIndividual;
    String? businessName;
    if (toBusiness) {
      businessName = await showDialog<String>(context: context, builder: (_) => _BusinessNameDialog(initial: _business.text));
      if (businessName == null) return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(dioProvider).put('/profile/buyer-type', data: {
        'type': toBusiness ? Role.buyerBusiness.wire : Role.buyerIndividual.wire,
        if (businessName != null) 'businessName': businessName,
      });
      ref.invalidate(profileProvider);
      await ref.read(authProvider.notifier).roleChanged(toBusiness ? Role.buyerBusiness : Role.buyerIndividual);
      if (!mounted) return;
      _toast(l.buyerTypeChanged);
      Navigator.of(context).pop();
    } on DioException catch (e) {
      if (mounted) _toast(errorCode(e) == 'BUYER_TYPE_LOCKED' ? l.buyerTypeLocked : l.buyerTypeFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _save() async {
    final l = AppLocalizations.of(context);
    if (!_form.currentState!.validate()) return;
    if (_name.text.trim().length < 2 ||
        (widget.role == Role.buyerBusiness &&
            _business.text.trim().length < 2)) {
      return;
    }
    setState(() => _busy = true);
    try {
      final dio = ref.read(dioProvider);
      await dio.put('/profile', data: {
        'displayName': _name.text.trim(),
        if (_opt(_business) != null) 'businessName': _opt(_business),
        if (widget.role == Role.buyerBusiness && _opt(_taxId) != null)
          'taxId': _opt(_taxId),
        'countryCode': _country,
        if (widget.role == Role.supplier && _licence.text.trim().isNotEmpty)
          'licenceReference': _licence.text.trim(),
        if (_opt(_city) != null) 'city': _opt(_city),
        if (_opt(_bio) != null) 'bio': _opt(_bio),
        if (widget.role.isProvider) 'locale': _locale,
        'languages': _languages.toList(),
        if (widget.role == Role.supplier) ...{
          'contactPerson': _contact.text.trim(),
          'deliveryCountries': _deliveryCountries,
        },
        if (widget.role == Role.logistics) ...{
          'serviceLanes': _lanes,
          'transportModes': _modes.toList(),
          'contactPerson': _contact.text.trim(),
          'transitTimes': _transit.text.trim(),
        },
      });
      if (widget.role.isProvider) {
        await dio.put('/profile/availability',
            data: {'availability': _availability});
      }
      if (widget.role == Role.agent || widget.role == Role.supplier) {
        await dio.put('/profile/categories',
            data: {'categoryIds': _categories.toList()});
      }

      ref.invalidate(profileProvider);
      if (!mounted) return;
      _toast(l.saved);
      if (!widget.onboarding) Navigator.of(context).pop();
    } catch (_) {
      if (mounted) _toast(l.saveFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _addDeliveryCountry(List<Json> countries) async {
    final available = countries
        .where((c) => !_deliveryCountries.contains(c['code']))
        .toList();
    if (available.isEmpty) return;
    final code = await showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(AppLocalizations.of(context).addDeliveryCountry),
        content: DropdownButtonFormField<String>(
          isExpanded: true,
          items: [
            for (final c in available)
              DropdownMenuItem(
                value: c['code'] as String,
                child: Text(c['name'] as String),
              ),
          ],
          onChanged: (value) => Navigator.of(d).pop(value),
        ),
      ),
    );
    if (code != null) setState(() => _deliveryCountries.add(code));
  }

  Future<void> _pickAvatar() async {
    final l = AppLocalizations.of(context);
    final res =
        await FilePicker.pickFiles(type: FileType.image, withData: true);
    final f = res?.files.single;
    if (f == null) return;
    if (f.bytes == null) {
      _toast(l.uploadFailed);
      return;
    }
    final type = contentTypeFor(f.name);
    if (type == null || f.size > 5 * 1024 * 1024) {
      _toast(l.uploadFailed);
      return;
    }
    setState(() => _busy = true);
    try {
      final dio = ref.read(dioProvider);
      // The avatar belongs to the profile row, so the profile must exist first.
      if (!_loaded || ref.read(profileProvider).valueOrNull == null) {
        if (!_form.currentState!.validate()) {
          _toast(l.photoNeedsProfile);
          return;
        }
        await _save();
      }
      final r = await dio.post('/profile/avatar/upload-url',
          data: {'contentType': type, 'sizeBytes': f.size});
      await uploadPresigned(
          upload: Map<String, dynamic>.from(r.data['upload'] as Map),
          bytes: f.bytes!,
          filename: f.name,
          contentType: type);
      final done =
          await dio.post('/profile/avatar', data: {'key': r.data['key']});
      ref.invalidate(profileProvider);
      if (mounted) {
        setState(() => _avatarUrl = done.data['avatarUrl'] as String?);
      }
    } catch (_) {
      if (mounted) _toast(l.uploadFailed);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickLanguages() async {
    final chosen = await showDialog<Set<String>>(context: context, builder: (_) => _LanguagesDialog(selected: _languages));
    if (chosen == null) return;
    setState(() {
      _languages
        ..clear()
        ..addAll(chosen);
    });
  }

  /// Adds one lane (origin country to destination country) chosen in a small dialog.
  Future<void> _addLane(List<Json> countries) async {
    final l = AppLocalizations.of(context);
    String? from;
    String? to;
    final lane = await showDialog<String>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, setD) => AlertDialog(
          title: Text(l.logiAddLane),
          content: Column(mainAxisSize: MainAxisSize.min, children: [
            for (final (label, value, set)
                in <(String, String?, void Function(String?))>[
              (l.logiFrom, from, (v) => setD(() => from = v)),
              (l.logiTo, to, (v) => setD(() => to = v))
            ])
              DropdownButtonFormField<String>(
                initialValue: value,
                isExpanded: true,
                decoration: InputDecoration(labelText: label),
                items: [
                  for (final c in countries)
                    DropdownMenuItem(
                        value: c['code'] as String,
                        child: Text(c['name'] as String))
                ],
                onChanged: set,
              ),
          ]),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(d), child: Text(l.cancel)),
            FilledButton(
                onPressed: from != null && to != null && from != to
                    ? () => Navigator.pop(d, '${from!}-${to!}')
                    : null,
                child: Text(l.save)),
          ],
        ),
      ),
    );
    if (lane != null && !_lanes.contains(lane)) {
      setState(() => _lanes.add(lane));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final profile = ref.watch(profileProvider);
    final countries = ref.watch(countriesProvider);
    final categories =
        widget.role.isProvider ? ref.watch(categoriesProvider) : null;
    profile.whenData(_fill);

    return Scaffold(
      appBar: AppBar(
        title: Text(widget.onboarding ? l.completeProfile : l.myProfile),
        automaticallyImplyLeading: !widget.onboarding,
        actions: widget.onboarding
            ? [
                TextButton(
                    onPressed: () => ref.read(authProvider.notifier).signOut(),
                    child: Text(l.signOut))
              ]
            : null,
      ),
      body: profile.isLoading || countries.isLoading
          ? const Center(child: CircularProgressIndicator())
          : profile.hasError || countries.hasError
              ? Center(
                  child: TextButton(
                    onPressed: () {
                      ref.invalidate(profileProvider);
                      ref.invalidate(countriesProvider);
                    },
                    child: Text(l.retry),
                  ),
                )
              : Form(
                  key: _form,
                  child: ListView(padding: const EdgeInsets.all(20), children: [
                    if (widget.onboarding)
                      Padding(
                          padding: const EdgeInsets.only(bottom: 16),
                          child: Text(l.completeProfileHint)),
                    Center(
                      child: Column(children: [
                        CircleAvatar(
                          radius: 44,
                          backgroundImage: _avatarUrl == null
                              ? null
                              : NetworkImage(_avatarUrl!),
                          child: _avatarUrl == null
                              ? const Icon(Icons.person, size: 44)
                              : null,
                        ),
                        TextButton(
                            onPressed: _busy ? null : _pickAvatar,
                            child: Text(l.changePhoto)),
                      ]),
                    ),
                    const SizedBox(height: 8),
                    TextFormField(
                      controller: _name,
                      decoration: InputDecoration(labelText: l.displayName),
                      validator: (v) =>
                          (v ?? '').trim().length < 2 ? l.required : null,
                    ),
                    if (widget.role == Role.buyerBusiness ||
                        widget.role.isProvider) ...[
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _business,
                        decoration: InputDecoration(
                            labelText: widget.role == Role.buyerBusiness
                                ? l.businessNameRequired
                                : l.businessName),
                        // A business buyer is identified by its business; providers may leave it empty.
                        validator: (v) {
                          if (widget.role == Role.buyerBusiness ||
                              widget.role == Role.supplier) {
                            return (v ?? '').trim().length < 2
                                ? l.required
                                : null;
                          }
                          return null;
                        },
                      ),
                    ],
                    if (widget.role == Role.buyerBusiness) ...[
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _taxId,
                        decoration: InputDecoration(
                            labelText: l.taxId, helperText: l.taxIdHelp),
                        validator: (v) =>
                            (v ?? '').trim().isEmpty || validTaxId(v!.trim())
                                ? null
                                : l.invalidTaxId,
                      ),
                    ],
                    if (widget.role == Role.supplier) ...[
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _licence,
                        decoration: const InputDecoration(
                          labelText: 'Business licence reference',
                          helperText: 'Enter your business licence reference.',
                        ),
                        validator: (v) =>
                            (v ?? '').trim().length < 2 ? l.required : null,
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: _contact,
                        maxLength: 120,
                        decoration: const InputDecoration(
                          labelText: 'Contact person',
                        ),
                        validator: (v) =>
                            (v ?? '').trim().isEmpty ? l.required : null,
                      ),
                      const SizedBox(height: 16),
                      Text(l.deliveryCountries,
                          style: Theme.of(context).textTheme.labelLarge),
                      const SizedBox(height: 8),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        for (final code in _deliveryCountries)
                          InputChip(
                            label: Text(countryName(countries.value, code)),
                            onDeleted: () =>
                                setState(() => _deliveryCountries.remove(code)),
                          ),
                        ActionChip(
                          avatar: const Icon(Icons.add, size: 18),
                          label: Text(l.addDeliveryCountry),
                          onPressed: () =>
                              _addDeliveryCountry(countries.value ?? <Json>[]),
                        ),
                      ]),
                    ],
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      initialValue: _country,
                      decoration: InputDecoration(labelText: l.country),
                      items: [
                        for (final c in countries.value ?? <Json>[])
                          DropdownMenuItem(
                              value: c['code'] as String,
                              child: Text(c['name'] as String)),
                      ],
                      onChanged: (v) => setState(() => _country = v),
                      validator: (v) => v == null ? l.required : null,
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                        controller: _city,
                        decoration: InputDecoration(labelText: l.city)),
                    const SizedBox(height: 12),
                    TextFormField(
                        controller: _bio,
                        maxLines: 3,
                        maxLength: 1000,
                        decoration: InputDecoration(labelText: l.bio)),
                    const SizedBox(height: 4),
                    FormField<Set<String>>(
                      initialValue: _languages,
                      builder: (_) => InkWell(
                        onTap: _pickLanguages,
                        child: InputDecorator(
                          decoration: InputDecoration(labelText: l.languages, suffixIcon: const Icon(Icons.arrow_drop_down)),
                          child: Text(_languages.isEmpty ? l.chooseLanguages : _languages.join(', '), style: TextStyle(color: _languages.isEmpty ? AppColors.muted : AppColors.text)),
                        ),
                      ),
                    ),
                    if (widget.role == Role.agent ||
                        widget.role == Role.supplier) ...[
                      const SizedBox(height: 16),
                      Text(l.categoryLabel,
                          style: Theme.of(context).textTheme.labelLarge),
                      const SizedBox(height: 8),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        for (final c in categories?.value ?? <Json>[])
                          Pill(
                            label: (_locale == 'zh' ? c['nameZh'] : c['nameEn'])
                                as String,
                            selected: _categories.contains(c['id']),
                            onTap: () => setState(() =>
                                _categories.contains(c['id'])
                                    ? _categories.remove(c['id'])
                                    : _categories.add(c['id'] as String)),
                          ),
                      ]),
                    ],
                    if (widget.role == Role.logistics) ...[
                      const SizedBox(height: 16),
                      Text(l.logiLanes,
                          style: Theme.of(context).textTheme.labelLarge),
                      const SizedBox(height: 8),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        for (final lane in _lanes)
                          InputChip(
                            label: Text(
                                '${countryName(countries.value, lane.substring(0, 2))} → ${countryName(countries.value, lane.substring(3, 5))}'),
                            onDeleted: () =>
                                setState(() => _lanes.remove(lane)),
                          ),
                        ActionChip(
                            avatar: const Icon(Icons.add, size: 18),
                            label: Text(l.logiAddLane),
                            onPressed: () =>
                                _addLane(countries.value ?? <Json>[])),
                      ]),
                      const SizedBox(height: 16),
                      Text(l.logiModes,
                          style: Theme.of(context).textTheme.labelLarge),
                      const SizedBox(height: 8),
                      Wrap(spacing: 8, children: [
                        for (final m in const ['AIR', 'SEA', 'ROAD'])
                          Pill(
                              label: shipmentModeLabel(l, m),
                              selected: _modes.contains(m),
                              onTap: () => setState(() => _modes.contains(m)
                                  ? _modes.remove(m)
                                  : _modes.add(m))),
                      ]),
                      const SizedBox(height: 12),
                      TextFormField(
                          controller: _contact,
                          maxLength: 120,
                          decoration:
                              InputDecoration(labelText: l.logiContact)),
                      TextFormField(
                          controller: _transit,
                          maxLength: 300,
                          decoration:
                              InputDecoration(labelText: l.logiTransitTimes)),
                    ],
                    if (widget.role.allowsChinese) ...[
                      const SizedBox(height: 16),
                      Text(l.language,
                          style: Theme.of(context).textTheme.labelLarge),
                      const SizedBox(height: 8),
                      SegmentedButton<String>(
                        segments: [
                          ButtonSegment(
                              value: 'en', label: Text(l.languageEnglish)),
                          ButtonSegment(
                              value: 'zh', label: Text(l.languageChinese))
                        ],
                        selected: {_locale},
                        onSelectionChanged: (s) =>
                            setState(() => _locale = s.first),
                      ),
                    ],
                    if (widget.role.isProvider) ...[
                      const SizedBox(height: 16),
                      Text(l.availability,
                          style: Theme.of(context).textTheme.labelLarge),
                      const SizedBox(height: 8),
                      SegmentedButton<String>(
                        segments: [
                          ButtonSegment(
                              value: 'AVAILABLE',
                              label: Text(l.availabilityAvailable)),
                          ButtonSegment(
                              value: 'BUSY', label: Text(l.availabilityBusy)),
                          ButtonSegment(
                              value: 'AWAY', label: Text(l.availabilityAway)),
                        ],
                        selected: {_availability},
                        onSelectionChanged: (s) =>
                            setState(() => _availability = s.first),
                      ),
                    ],
                    if (widget.role.isBuyer && !widget.onboarding) ...[
                      const SizedBox(height: 24),
                      Text(l.buyerTypeTitle, style: Theme.of(context).textTheme.labelLarge),
                      const SizedBox(height: 4),
                      Text(widget.role == Role.buyerBusiness ? l.buyerTypeBusiness : l.buyerTypeIndividual, style: const TextStyle(color: AppColors.muted)),
                      const SizedBox(height: 8),
                      OutlinedButton(
                        onPressed: _busy ? null : _switchBuyerType,
                        child: Text(widget.role == Role.buyerBusiness ? l.buyerTypeSwitchToIndividual : l.buyerTypeSwitchToBusiness),
                      ),
                    ],
                    const SizedBox(height: 24),
                    FilledButton(
                      onPressed: _busy ? null : _save,
                      child: _busy
                          ? const SizedBox(
                              height: 20,
                              width: 20,
                              child: CircularProgressIndicator(strokeWidth: 2))
                          : Text(l.save),
                    ),
                  ]),
                ),
    );
  }
}

/// Asks for the business name (at least 2 characters). It owns its text controller so it is disposed only after the dialog has gone.
class _BusinessNameDialog extends StatefulWidget {
  const _BusinessNameDialog({required this.initial});
  final String initial;

  @override
  State<_BusinessNameDialog> createState() => _BusinessNameDialogState();
}

class _BusinessNameDialogState extends State<_BusinessNameDialog> {
  late final _name = TextEditingController(text: widget.initial);

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l.buyerTypeSwitchToBusiness),
      content: TextField(controller: _name, autofocus: true, onChanged: (_) => setState(() {}), decoration: InputDecoration(labelText: l.buyerTypeBusinessName)),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(l.cancel)),
        TextButton(onPressed: _name.text.trim().length < 2 ? null : () => Navigator.pop(context, _name.text.trim()), child: Text(l.confirm)),
      ],
    );
  }
}

/// A checklist of languages. It owns its selection so the profile only changes when the user confirms.
class _LanguagesDialog extends StatefulWidget {
  const _LanguagesDialog({required this.selected});
  final Set<String> selected;

  @override
  State<_LanguagesDialog> createState() => _LanguagesDialogState();
}

class _LanguagesDialogState extends State<_LanguagesDialog> {
  late final Set<String> _picked = {...widget.selected};

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    // Keep anything already saved that is not in the standard list, so it is not silently dropped.
    final all = [...spokenLanguages, for (final x in widget.selected) if (!spokenLanguages.contains(x)) x];
    return AlertDialog(
      title: Text(l.languages),
      content: SizedBox(
        width: double.maxFinite,
        child: ListView(shrinkWrap: true, children: [
          for (final name in all)
            CheckboxListTile(
              value: _picked.contains(name),
              title: Text(name),
              controlAffinity: ListTileControlAffinity.leading,
              onChanged: (v) => setState(() => v == true ? _picked.add(name) : _picked.remove(name)),
            ),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(l.cancel)),
        TextButton(onPressed: () => Navigator.pop(context, _picked), child: Text(l.confirm)),
      ],
    );
  }
}
