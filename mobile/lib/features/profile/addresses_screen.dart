import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import 'profile_repository.dart';

class AddressesScreen extends ConsumerWidget {
  const AddressesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final addresses = ref.watch(addressesProvider);

    Future<void> run(Future<void> Function() action) async {
      try {
        await action();
        ref.invalidate(addressesProvider);
      } catch (_) {
        if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(l.addresses)),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final added = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const _AddressForm()));
          if (added == true) ref.invalidate(addressesProvider);
        },
        icon: const Icon(Icons.add),
        label: Text(l.addAddress),
      ),
      body: addresses.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(addressesProvider), child: Text(l.retry))),
        data: (list) => list.isEmpty
            ? Center(child: Text(l.noAddresses))
            : ListView(padding: const EdgeInsets.only(bottom: 88), children: [
                for (final a in list)
                  ListTile(
                    title: Text('${a['label']} · ${a['recipient']}'),
                    subtitle: Text([a['line1'], a['line2'], a['city'], a['countryCode']].where((s) => s != null && '$s'.isNotEmpty).join(', ')),
                    leading: Icon(a['isDefault'] == true ? Icons.star : Icons.place_outlined),
                    trailing: PopupMenuButton<String>(
                      onSelected: (v) => run(() async {
                        final dio = ref.read(dioProvider);
                        if (v == 'delete') {
                          await dio.delete('/addresses/${a['id']}');
                        } else {
                          final body = Map<String, dynamic>.from(a)
                            ..removeWhere((k, _) => !_formFields.contains(k))
                            ..removeWhere((_, v) => v == null)
                            ..['isDefault'] = true;
                          await dio.put('/addresses/${a['id']}', data: body);
                        }
                      }),
                      itemBuilder: (_) => [
                        if (a['isDefault'] != true) PopupMenuItem(value: 'default', child: Text(l.makeDefault)),
                        PopupMenuItem(value: 'delete', child: Text(l.delete)),
                      ],
                    ),
                  ),
              ]),
      ),
    );
  }
}

const _formFields = {'label', 'recipient', 'phone', 'line1', 'line2', 'city', 'region', 'postalCode', 'countryCode'};

class _AddressForm extends ConsumerStatefulWidget {
  const _AddressForm();

  @override
  ConsumerState<_AddressForm> createState() => _AddressFormState();
}

class _AddressFormState extends ConsumerState<_AddressForm> {
  final _form = GlobalKey<FormState>();
  final _c = {for (final k in ['label', 'recipient', 'phone', 'line1', 'line2', 'city', 'region', 'postalCode']) k: TextEditingController()};
  String? _country;
  bool _busy = false;

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final l = AppLocalizations.of(context);
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await ref.read(dioProvider).post('/addresses', data: {
        for (final e in _c.entries)
          if (e.value.text.trim().isNotEmpty) e.key: e.value.text.trim(),
        'countryCode': _country,
      });
      if (mounted) Navigator.of(context).pop(true);
    } catch (_) {
      if (mounted) {
        setState(() => _busy = false);
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final countries = ref.watch(countriesProvider).value ?? <Json>[];
    String? req(String? v) => (v ?? '').trim().isEmpty ? l.required : null;
    Widget field(String key, String label, {bool required = false, TextInputType? type}) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextFormField(
            controller: _c[key],
            keyboardType: type,
            decoration: InputDecoration(labelText: label),
            validator: required ? req : null,
          ),
        );

    return Scaffold(
      appBar: AppBar(title: Text(l.addAddress)),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(20), children: [
          field('label', l.addressLabel, required: true),
          field('recipient', l.recipient, required: true),
          field('phone', l.phone, type: TextInputType.phone),
          field('line1', l.addressLine1, required: true),
          field('line2', l.addressLine2),
          field('city', l.city, required: true),
          field('region', l.region),
          field('postalCode', l.postalCode),
          DropdownButtonFormField<String>(
            initialValue: _country,
            decoration: InputDecoration(labelText: l.country),
            items: [for (final c in countries) DropdownMenuItem(value: c['code'] as String, child: Text(c['name'] as String))],
            onChanged: (v) => setState(() => _country = v),
            validator: (v) => v == null ? l.required : null,
          ),
          const SizedBox(height: 24),
          FilledButton(onPressed: _busy ? null : _save, child: Text(l.save)),
        ]),
      ),
    );
  }
}
