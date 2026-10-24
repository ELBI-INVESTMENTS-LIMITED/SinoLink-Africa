import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';

/// Builds or revises a quotation. The server adds the platform fee and works out every total (FR-QUO);
/// this form only collects what the provider charges.
class QuoteFormScreen extends ConsumerStatefulWidget {
  const QuoteFormScreen({super.key, required this.request});
  final Json request;

  @override
  ConsumerState<QuoteFormScreen> createState() => _QuoteFormScreenState();
}

class _QuoteFormScreenState extends ConsumerState<QuoteFormScreen> {
  final _form = GlobalKey<FormState>();
  final _item = TextEditingController();
  final _shipping = TextEditingController(text: '0');
  final _other = TextEditingController(text: '0');
  final _lead = TextEditingController();
  final _note = TextEditingController();
  late String _currency = widget.request['currency'] as String;
  DateTime _validUntil = DateTime.now().add(const Duration(days: 7));
  bool _busy = false;
  Json? _result;

  @override
  void dispose() {
    for (final c in [_item, _shipping, _other, _lead, _note]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _pickDate() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _validUntil,
      firstDate: DateTime.now().add(const Duration(days: 1)),
      lastDate: DateTime.now().add(const Duration(days: 90)),
    );
    if (d != null) setState(() => _validUntil = d);
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    if (!_form.currentState!.validate()) return;
    final exp = exponentFor(ref.read(currenciesProvider).value, _currency);
    final item = parseMajor(_item.text, exp);
    final shipping = parseMajor(_shipping.text, exp);
    final other = parseMajor(_other.text, exp);
    if (item == null || shipping == null || other == null) return;
    setState(() => _busy = true);
    try {
      final r = await ref.read(dioProvider).post(
        '/inbox/${widget.request['id']}/quotation',
        options: idempotent(),
        data: {
          'currency': _currency,
          'itemMinor': item,
          'shippingMinor': shipping,
          'otherMinor': other,
          'leadTimeDays': int.parse(_lead.text.trim()),
          // End of the chosen day, so "valid until Friday" includes Friday.
          'validUntil': DateTime(_validUntil.year, _validUntil.month, _validUntil.day, 23, 59).toUtc().toIso8601String(),
          if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
        },
      );
      if (mounted) setState(() => _result = Map<String, dynamic>.from(r.data as Map));
    } on DioException catch (e) {
      final code = errorCode(e);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(code == 'FX_UNAVAILABLE' ? l.fxUnavailable : code == 'KYC_REQUIRED' ? l.verificationRequired : l.saveFailed)));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final currencies = ref.watch(currenciesProvider).value ?? <Json>[];
    final exp = exponentFor(currencies, _currency);
    String? amount(String? v) => parseMajor(v ?? '', exp) == null ? l.invalidAmount : null;

    if (_result != null) {
      final r = _result!;
      return Scaffold(
        appBar: AppBar(title: Text(l.sendQuotation)),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          Text(l.quotationSent, style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 12),
          Text('${l.subtotal}: ${formatMinor('${r['subtotalMinor']}', _currency, exp)}'),
          Text('${l.platformFee}: ${formatMinor('${r['feeMinor']}', _currency, exp)}'),
          Text('${l.buyerPays}: ${formatMinor('${r['totalMinor']}', _currency, exp)}', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 20),
          FilledButton(onPressed: () => Navigator.of(context).pop(), child: Text(l.done)),
        ]),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(l.sendQuotation)),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(20), children: [
          Text(widget.request['title'] as String, style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            initialValue: _currency,
            decoration: InputDecoration(labelText: l.currency),
            items: [for (final c in currencies) DropdownMenuItem(value: c['code'] as String, child: Text('${c['code']} · ${c['name']}'))],
            onChanged: (v) => setState(() => _currency = v ?? _currency),
          ),
          const SizedBox(height: 12),
          TextFormField(controller: _item, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.itemsCost), validator: (v) => amount(v) ?? (parseMajor(v!, exp) == '0' ? l.required : null)),
          const SizedBox(height: 12),
          TextFormField(controller: _shipping, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.shippingCost), validator: amount),
          const SizedBox(height: 12),
          TextFormField(controller: _other, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.otherCosts), validator: amount),
          const SizedBox(height: 12),
          TextFormField(
            controller: _lead,
            keyboardType: TextInputType.number,
            decoration: InputDecoration(labelText: '${l.leadTime} (${l.days})'),
            validator: (v) {
              final n = int.tryParse((v ?? '').trim());
              return n == null || n < 1 || n > 365 ? l.required : null;
            },
          ),
          const SizedBox(height: 12),
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(l.validUntil),
            subtitle: Text(_validUntil.toIso8601String().substring(0, 10)),
            trailing: const Icon(Icons.calendar_today_outlined),
            onTap: _pickDate,
          ),
          TextFormField(controller: _note, maxLines: 3, maxLength: 1000, decoration: InputDecoration(labelText: l.noteOptional)),
          const SizedBox(height: 4),
          Text(l.feeAddedNote, style: Theme.of(context).textTheme.bodySmall),
          const SizedBox(height: 16),
          FilledButton(onPressed: _busy ? null : _submit, child: Text(l.sendQuotation)),
        ]),
      ),
    );
  }
}
