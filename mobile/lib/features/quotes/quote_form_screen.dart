import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';
import 'my_quotes_screen.dart';

/// Sum of what the provider has typed so far, in minor units, or null while any amount cannot be read.
BigInt? quoteSubtotal(int exponent,
    {required String items, required String shipping, required String other}) {
  final parts = [
    parseMajor(items, exponent),
    parseMajor(shipping, exponent),
    parseMajor(other, exponent)
  ];
  if (parts.any((p) => p == null)) return null;
  return parts.fold<BigInt>(BigInt.zero, (sum, p) => sum + BigInt.parse(p!));
}

/// Quotation builder (design PA-08): every line the buyer will see is an input, and the figure that matters sits in a
/// dark summary card that updates as the provider types.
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
  Json? _preview;
  int _previewRequest = 0;
  Timer? _previewTimer;

  @override
  void initState() {
    super.initState();
    // The summary follows the typing.
    for (final c in [_item, _shipping, _other]) {
      c.addListener(() {
        if (mounted) setState(() {});
        _refreshPreview();
      });
    }
  }

  Future<void> _refreshPreview() async {
    _previewTimer?.cancel();
    final currencies = ref.read(currenciesProvider).value;
    final exp = exponentFor(currencies, _currency);
    final item = parseMajor(_item.text, exp);
    final shipping = parseMajor(_shipping.text, exp);
    final other = parseMajor(_other.text, exp);
    if (item == null || shipping == null || other == null || item == '0') {
      if (mounted) setState(() => _preview = null);
      return;
    }
    final request = ++_previewRequest;
    final completer = Completer<void>();
    _previewTimer =
        Timer(const Duration(milliseconds: 250), completer.complete);
    await completer.future;
    if (request != _previewRequest || !mounted) return;
    try {
      final response = await ref.read(dioProvider).post(
        '/inbox/${widget.request['id']}/quotation/preview',
        data: {
          'currency': _currency,
          'itemMinor': item,
          'shippingMinor': shipping,
          'otherMinor': other,
          'leadTimeDays': int.tryParse(_lead.text.trim()) ?? 0,
          'validUntil': _validUntil.toUtc().toIso8601String(),
        },
      );
      if (request == _previewRequest && mounted) {
        setState(
            () => _preview = Map<String, dynamic>.from(response.data as Map));
      }
    } on DioException {
      if (request == _previewRequest && mounted) {
        setState(() => _preview = null);
      }
    }
  }

  @override
  void dispose() {
    _previewTimer?.cancel();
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
          'validUntil': DateTime(
                  _validUntil.year, _validUntil.month, _validUntil.day, 23, 59)
              .toUtc()
              .toIso8601String(),
          if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
        },
      );
      ref.invalidate(myQuotationsProvider);
      if (mounted) {
        setState(() => _result = Map<String, dynamic>.from(r.data as Map));
      }
    } on DioException catch (e) {
      final code = errorCode(e);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(code == 'FX_UNAVAILABLE'
                ? l.fxUnavailable
                : code == 'KYC_REQUIRED'
                    ? l.verificationRequired
                    : l.saveFailed)));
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
    String? amount(String? v) =>
        parseMajor(v ?? '', exp) == null ? l.invalidAmount : null;

    if (_result != null) {
      return _SentView(result: _result!, currency: _currency, exponent: exp);
    }

    final subtotal = quoteSubtotal(exp,
        items: _item.text, shipping: _shipping.text, other: _other.text);
    String line(String field) =>
        formatMinor(parseMajor(field, exp) ?? '0', _currency, exp);
    Widget summaryRow(String label, String value, {bool total = false}) =>
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child:
              Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            Text(label,
                style: TextStyle(
                    color: total ? Colors.white : const Color(0xFFD5E8E1),
                    fontWeight: total ? FontWeight.w700 : FontWeight.w400,
                    fontSize: total ? 18 : 15)),
            Text(value,
                style: monoStyle(
                    size: total ? 16 : 14,
                    color: total ? AppColors.amber : const Color(0xFFD5E8E1),
                    weight: total ? FontWeight.w700 : FontWeight.w500)),
          ]),
        );

    return Scaffold(
      appBar: AppBar(title: Text(l.quotationTitle)),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Text(widget.request['title'] as String, style: displayStyle(20)),
          const SizedBox(height: 4),
          Text(l.quoteBuilderIntro,
              style: const TextStyle(
                  fontSize: 14, color: AppColors.muted, height: 1.4)),
          const SizedBox(height: 16),
          Text(l.currency, style: Theme.of(context).textTheme.labelMedium),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final c in currencies)
              Pill(
                label: '${c['code']}',
                selected: _currency == c['code'],
                onTap: () {
                  setState(() => _currency = c['code'] as String);
                  _refreshPreview();
                },
              ),
          ]),
          const SizedBox(height: 14),
          LabeledField(
              label: l.itemsCost,
              controller: _item,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              validator: (v) =>
                  amount(v) ??
                  (parseMajor(v!, exp) == '0' ? l.required : null)),
          const SizedBox(height: 14),
          LabeledField(
              label: l.shippingCost,
              controller: _shipping,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              validator: amount),
          const SizedBox(height: 14),
          LabeledField(
              label: l.otherCosts,
              controller: _other,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              validator: amount),
          const SizedBox(height: 14),
          LabeledField(
            label: '${l.leadTime} (${l.days})',
            controller: _lead,
            keyboardType: TextInputType.number,
            validator: (v) {
              final n = int.tryParse((v ?? '').trim());
              return n == null || n < 1 || n > 365 ? l.required : null;
            },
          ),
          const SizedBox(height: 14),
          LabeledField(
              label: l.validUntil,
              controller: TextEditingController(
                  text: _validUntil.toIso8601String().substring(0, 10)),
              readOnly: true,
              onTap: _pickDate,
              suffixIcon: const Icon(Icons.calendar_today_outlined)),
          const SizedBox(height: 14),
          LabeledField(
              label: l.noteOptional,
              controller: _note,
              maxLines: 3,
              maxLength: 1000),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
                color: AppColors.dark, borderRadius: BorderRadius.circular(16)),
            child: Column(children: [
              summaryRow(l.itemsCost, line(_item.text)),
              summaryRow(l.shippingCost, line(_shipping.text)),
              summaryRow(l.otherCosts, line(_other.text)),
              const Divider(color: Colors.white24, height: 20),
              summaryRow(
                  l.subtotal,
                  subtotal == null
                      ? '—'
                      : formatMinor('$subtotal', _currency, exp)),
              if (_preview != null)
                summaryRow(l.platformFee,
                    formatMinor('${_preview!['feeMinor']}', _currency, exp)),
              summaryRow(
                l.buyerPays,
                _preview == null
                    ? '—'
                    : formatMinor(
                        '${_preview!['buyerTotalMinor'] ?? _preview!['totalMinor']}',
                        widget.request['currency'] as String,
                        exponentFor(
                            currencies, widget.request['currency'] as String),
                      ),
                total: true,
              ),
            ]),
          ),
          const SizedBox(height: 8),
          Text(l.feeAddedNote,
              style: const TextStyle(
                  fontSize: 13, color: AppColors.muted, height: 1.4)),
          const SizedBox(height: 16),
          FilledButton(
              onPressed: _busy ? null : _submit,
              child: _busy
                  ? const SizedBox(
                      height: 20,
                      width: 20,
                      child: CircularProgressIndicator(strokeWidth: 2))
                  : Text(l.sendQuotation)),
        ]),
      ),
    );
  }
}

/// Confirmation after sending: the buyer was told, and what the buyer will pay (design: Sent).
class _SentView extends StatelessWidget {
  const _SentView(
      {required this.result, required this.currency, required this.exponent});
  final Json result;
  final String currency;
  final int exponent;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Center(
                    child: Container(
                        width: 84,
                        height: 84,
                        decoration: const BoxDecoration(
                            color: AppColors.tint, shape: BoxShape.circle),
                        child: const Icon(Icons.check_rounded,
                            size: 44, color: AppColors.primary))),
                const SizedBox(height: 18),
                Text(l.quoteSentTitle,
                    textAlign: TextAlign.center, style: displayStyle(28)),
                const SizedBox(height: 18),
                Text(l.quoteSentBody,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                        fontSize: 16, height: 1.45, color: AppColors.text2)),
                const SizedBox(height: 18),
                Center(
                    child: StatusChip(
                        '${l.buyerPays}: ${formatMinor('${result['totalMinor']}', currency, exponent)}',
                        Tone.info)),
                const SizedBox(height: 24),
                FilledButton(
                  onPressed: () => Navigator.of(context).pushReplacement(
                      MaterialPageRoute(
                          builder: (_) => Scaffold(
                              appBar: AppBar(title: Text(l.menuQuotations)),
                              body: const MyQuotesScreen()))),
                  child: Text(l.toMyQuotations),
                ),
                const SizedBox(height: 10),
                OutlinedButton(
                    onPressed: () => Navigator.of(context).pop(),
                    child: Text(l.done)),
              ]),
        ),
      ),
    );
  }
}
