import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';
import 'logistics_repository.dart';

/// A shipment request and the partner's quote on it (FR-LOG-04): what is being moved and where, then price and transit time.
class LogisticsRequestScreen extends ConsumerStatefulWidget {
  const LogisticsRequestScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<LogisticsRequestScreen> createState() => _LogisticsRequestScreenState();
}

class _LogisticsRequestScreenState extends ConsumerState<LogisticsRequestScreen> {
  final _form = GlobalKey<FormState>();
  final _price = TextEditingController();
  final _days = TextEditingController();
  final _note = TextEditingController();
  String? _currency;
  bool _filled = false;
  bool _busy = false;
  bool _failed = false;

  @override
  void dispose() {
    for (final c in [_price, _days, _note]) {
      c.dispose();
    }
    super.dispose();
  }

  // Start the form from the quote already sent, so revising is a small change.
  void _fill(Json r, List<Json>? currencies) {
    if (_filled) return;
    _filled = true;
    final q = r['myQuote'] as Map?;
    if (q == null) return;
    final cur = q['currency'] as String;
    _currency = cur;
    _price.text = minorToMajor('${q['amountMinor']}', exponentFor(currencies, cur));
    _days.text = '${q['transitDays']}';
    _note.text = (q['note'] as String?) ?? '';
  }

  Future<void> _send(List<Json>? currencies) async {
    if (!_form.currentState!.validate()) return;
    final cur = _currency!;
    final minor = parseMajor(_price.text, exponentFor(currencies, cur))!;
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      await ref.read(dioProvider).post('/logistics/requests/${widget.id}/quote', options: idempotent(), data: {
        'amountMinor': minor,
        'currency': cur,
        'transitDays': int.parse(_days.text.trim()),
        if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
      });
      ref.invalidate(shipmentRequestProvider(widget.id));
      ref.invalidate(shipmentRequestsProvider);
    } on DioException {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _withdraw() async {
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      await ref.read(dioProvider).post('/logistics/requests/${widget.id}/quote/withdraw');
      ref.invalidate(shipmentRequestProvider(widget.id));
      ref.invalidate(shipmentRequestsProvider);
    } on DioException {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final locale = Localizations.localeOf(context).toString();
    final detail = ref.watch(shipmentRequestProvider(widget.id));
    final countries = ref.watch(countriesProvider).valueOrNull;
    final currencies = ref.watch(currenciesProvider).valueOrNull;
    return Scaffold(
      appBar: AppBar(title: Text(l.logiRequestTitle)),
      body: SafeArea(
        child: detail.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(shipmentRequestProvider(widget.id)), child: Text(l.retry))),
          data: (r) {
            _fill(r, currencies);
            final q = r['myQuote'] as Map?;
            final status = q?['status'] as String?;
            final open = r['status'] == 'OPEN';
            // A quote can be sent or revised until the provider has decided.
            final canQuote = open && (status == null || status == 'SUBMITTED' || status == 'WITHDRAWN');
            final mode = requestModeLabel(l, r);
            final facts = <(String, String)>[
              (l.logiLane, laneLabel(countries, r['originCountry'] as String, r['destinationCountry'] as String)),
              if (mode != null) (l.shipmentTransport, mode),
              if (cargoSummary(l, r).isNotEmpty) (l.logiRequestTitle, cargoSummary(l, r)),
              if (r['readyDate'] != null) (l.logiReadyDate, DateFormat('d MMM yyyy', locale).format(DateTime.parse(r['readyDate'] as String).toLocal())),
              if ((r['notes'] as String?)?.isNotEmpty == true) (l.logiNotes, r['notes'] as String),
            ];
            return ListView(padding: const EdgeInsets.all(16), children: [
              if (status == 'ACCEPTED') ...[Banner12(l.logiQuoteChosen), const SizedBox(height: 12)],
              if (status == 'REJECTED') ...[Banner12(l.logiQuoteNotChosen, tone: Tone.mute), const SizedBox(height: 12)],
              PCard(
                child: Column(children: [
                  for (final (i, f) in facts.indexed)
                    Padding(
                      padding: EdgeInsets.only(top: i == 0 ? 0 : 8),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                        Text(f.$1, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
                        const SizedBox(width: 12),
                        Flexible(child: Text(f.$2, textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w600))),
                      ]),
                    ),
                ]),
              ),
              const SizedBox(height: 16),
              if (canQuote)
                Form(
                  key: _form,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Eyebrow(l.logiYourQuote),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<String>(
                      initialValue: _currency,
                      decoration: InputDecoration(labelText: l.currency),
                      items: [for (final c in currencies ?? <Json>[]) DropdownMenuItem(value: c['code'] as String, child: Text(c['code'] as String))],
                      onChanged: (v) => setState(() => _currency = v),
                      validator: (v) => v == null ? l.required : null,
                    ),
                    const SizedBox(height: 12),
                    LabeledField(
                      label: l.logiPrice,
                      controller: _price,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      validator: (v) {
                        final minor = _currency == null ? null : parseMajor(v ?? '', exponentFor(currencies, _currency!));
                        return minor == null || BigInt.parse(minor) <= BigInt.zero ? l.required : null;
                      },
                    ),
                    const SizedBox(height: 12),
                    LabeledField(
                      label: l.logiTransitDays,
                      controller: _days,
                      keyboardType: TextInputType.number,
                      validator: (v) {
                        final n = int.tryParse((v ?? '').trim());
                        return n == null || n < 1 || n > 365 ? l.required : null;
                      },
                    ),
                    const SizedBox(height: 12),
                    LabeledField(label: l.logiQuoteNote, controller: _note, maxLines: 3, maxLength: 500),
                    if (_failed) Padding(padding: const EdgeInsets.only(top: 6), child: Text(l.saveFailed, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600))),
                    const SizedBox(height: 12),
                    FilledButton(
                      onPressed: _busy ? null : () => _send(currencies),
                      child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(status == 'SUBMITTED' ? l.logiReviseQuote : l.logiSendQuote),
                    ),
                    if (status == 'SUBMITTED') TextButton(onPressed: _busy ? null : _withdraw, child: Text(l.logiWithdraw)),
                  ]),
                )
              else if (q != null)
                PCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Eyebrow(l.logiYourQuote),
                    const SizedBox(height: 6),
                    Text(formatMinor('${q['amountMinor']}', q['currency'] as String, exponentFor(currencies, q['currency'] as String)), style: monoStyle(size: 20, weight: FontWeight.w700)),
                    Text('${q['transitDays']} ${l.carrierDays}', style: const TextStyle(color: AppColors.muted)),
                  ]),
                ),
            ]);
          },
        ),
      ),
    );
  }
}
