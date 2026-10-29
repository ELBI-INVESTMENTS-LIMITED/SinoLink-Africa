import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../orders/orders_repository.dart';
import '../orders/shipment_section.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';
import 'logistics_repository.dart';

/// The provider's call for a carrier on a paid order (FR-LOG-04): post the request, compare the partners' quotes, choose one.
class CarrierScreen extends ConsumerStatefulWidget {
  const CarrierScreen({super.key, required this.orderId});
  final String orderId;

  @override
  ConsumerState<CarrierScreen> createState() => _CarrierScreenState();
}

class _CarrierScreenState extends ConsumerState<CarrierScreen> {
  final _form = GlobalKey<FormState>();
  final _packages = TextEditingController();
  final _weight = TextEditingController();
  final _volume = TextEditingController();
  final _notes = TextEditingController();
  String? _from;
  String? _to;
  String? _mode;
  DateTime? _ready;
  bool _prefilled = false;
  bool _busy = false;
  bool _failed = false;

  @override
  void dispose() {
    for (final c in [_packages, _weight, _volume, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  // The goods usually leave from the provider's own country and go to the country on the order's delivery address.
  void _prefill() {
    if (_prefilled) return;
    final mine = ref.read(profileProvider).valueOrNull?['countryCode'] as String?;
    final addr = ref.read(orderDetailProvider(widget.orderId)).valueOrNull?['shippingAddress'] as Map?;
    _prefilled = true;
    _from = mine;
    _to = addr?['countryCode'] as String?;
  }

  void _refresh() {
    ref.invalidate(orderShipmentRequestProvider(widget.orderId));
    ref.invalidate(orderDetailProvider(widget.orderId));
  }

  Future<void> _call(Future<void> Function(Dio dio) run) async {
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      await run(ref.read(dioProvider));
      _refresh();
    } on DioException {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _post() async {
    if (!_form.currentState!.validate()) return;
    final count = int.tryParse(_packages.text.trim());
    final kg = double.tryParse(_weight.text.trim().replaceAll(',', '.'));
    final cbm = double.tryParse(_volume.text.trim().replaceAll(',', '.'));
    await _call((dio) => dio.post('/orders/${widget.orderId}/shipment-request', options: idempotent(), data: {
          'originCountry': _from,
          'destinationCountry': _to,
          if (_mode != null) 'mode': _mode,
          if (count != null && count > 0) 'packages': count,
          if (kg != null && kg >= 0) 'weightKg': double.parse(kg.toStringAsFixed(2)),
          if (cbm != null && cbm >= 0) 'volumeCbm': double.parse(cbm.toStringAsFixed(3)),
          if (_ready != null) 'readyDate': _ready!.toUtc().toIso8601String(),
          if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
        }));
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final locale = Localizations.localeOf(context).toString();
    final request = ref.watch(orderShipmentRequestProvider(widget.orderId));
    final countries = ref.watch(countriesProvider).valueOrNull;
    final currencies = ref.watch(currenciesProvider).valueOrNull;
    ref.watch(profileProvider);
    ref.watch(orderDetailProvider(widget.orderId));
    const errorStyle = TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600);

    return Scaffold(
      appBar: AppBar(title: Text(l.carrierTitle)),
      body: SafeArea(
        child: request.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, __) => Center(child: TextButton(onPressed: _refresh, child: Text(l.retry))),
          data: (r) {
            if (r == null) {
              _prefill();
              return Form(
                key: _form,
                child: ListView(padding: const EdgeInsets.all(16), children: [
                  Text(l.carrierIntro, style: const TextStyle(color: AppColors.muted)),
                  const SizedBox(height: 12),
                  for (final (label, value, set) in <(String, String?, void Function(String?))>[(l.logiFrom, _from, (v) => setState(() => _from = v)), (l.logiTo, _to, (v) => setState(() => _to = v))]) ...[
                    DropdownButtonFormField<String>(
                      initialValue: value,
                      isExpanded: true,
                      decoration: InputDecoration(labelText: label),
                      items: [for (final c in countries ?? <Json>[]) DropdownMenuItem(value: c['code'] as String, child: Text(c['name'] as String))],
                      onChanged: set,
                      validator: (v) => v == null || (_from != null && _from == _to) ? l.required : null,
                    ),
                    const SizedBox(height: 12),
                  ],
                  Text(l.shipmentTransport, style: Theme.of(context).textTheme.labelMedium),
                  const SizedBox(height: 6),
                  Wrap(spacing: 8, children: [
                    for (final m in const ['AIR', 'SEA', 'ROAD']) Pill(label: shipmentModeLabel(l, m), selected: _mode == m, onTap: () => setState(() => _mode = _mode == m ? null : m)),
                  ]),
                  TextFormField(controller: _packages, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: l.shipmentPackages)),
                  TextFormField(controller: _weight, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.shipmentWeight)),
                  TextFormField(controller: _volume, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.shipmentVolume)),
                  const SizedBox(height: 8),
                  OutlinedButton(
                    onPressed: () async {
                      final p = await showDatePicker(context: context, initialDate: _ready ?? DateTime.now(), firstDate: DateTime.now(), lastDate: DateTime.now().add(const Duration(days: 365)));
                      if (p != null) setState(() => _ready = p);
                    },
                    child: Text(_ready == null ? l.logiReadyDate : '${l.logiReadyDate}: ${DateFormat('d MMM yyyy', locale).format(_ready!)}'),
                  ),
                  TextFormField(controller: _notes, maxLines: 3, maxLength: 1000, decoration: InputDecoration(labelText: l.logiNotes)),
                  if (_failed) Padding(padding: const EdgeInsets.only(top: 6), child: Text(l.saveFailed, style: errorStyle)),
                  const SizedBox(height: 12),
                  FilledButton(onPressed: _busy ? null : _post, child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.carrierPost)),
                ]),
              );
            }

            final assigned = r['status'] == 'ASSIGNED';
            final quotes = [for (final q in r['quotes'] as List) Map<String, dynamic>.from(q as Map)];
            final mode = requestModeLabel(l, r);
            final chosen = assigned ? quotes.where((q) => q['id'] == r['assignedQuoteId']).firstOrNull : null;
            return ListView(padding: const EdgeInsets.all(16), children: [
              PCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(laneLabel(countries, r['originCountry'] as String, r['destinationCountry'] as String), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  Text([if (mode != null) mode, cargoSummary(l, r)].where((s) => s.isNotEmpty).join(' · '), style: const TextStyle(color: AppColors.muted)),
                ]),
              ),
              const SizedBox(height: 12),
              if (assigned) Banner12(l.carrierChosen) else if (quotes.isEmpty) Banner12(l.carrierWaiting, tone: Tone.info),
              if (assigned && chosen != null) ...[
                const SizedBox(height: 8),
                Text('${chosen['partnerName'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
              ],
              for (final q in quotes) ...[
                const SizedBox(height: 12),
                PCard(
                  borderColor: q['id'] == r['assignedQuoteId'] ? AppColors.primary : AppColors.border,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${q['partnerName'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 4),
                    Text(formatMinor('${q['amountMinor']}', q['currency'] as String, exponentFor(currencies, q['currency'] as String)), style: monoStyle(size: 18, weight: FontWeight.w700)),
                    Text('${q['transitDays']} ${l.carrierDays}', style: const TextStyle(color: AppColors.muted)),
                    if ((q['note'] as String?)?.isNotEmpty == true) Padding(padding: const EdgeInsets.only(top: 6), child: Text(q['note'] as String)),
                    if (!assigned && q['status'] == 'SUBMITTED') ...[
                      const SizedBox(height: 10),
                      FilledButton(
                        onPressed: _busy ? null : () => _call((dio) => dio.post('/shipment-requests/${r['id']}/accept', options: idempotent(), data: {'quoteId': q['id']})),
                        child: Text(l.carrierAccept),
                      ),
                    ],
                  ]),
                ),
              ],
              if (_failed) Padding(padding: const EdgeInsets.only(top: 10), child: Text(l.saveFailed, style: errorStyle)),
              const SizedBox(height: 12),
              TextButton(onPressed: _busy ? null : () => _call((dio) => dio.post('/shipment-requests/${r['id']}/cancel')), child: Text(l.carrierCancel)),
            ]);
          },
        ),
      ),
    );
  }
}
