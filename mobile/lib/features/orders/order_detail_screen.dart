import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/secure_screen.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/api/api_client.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../logistics/carrier_screen.dart';
import 'dispute_screen.dart';
import 'issue_screen.dart';
import 'order_timeline.dart';
import 'shipment_section.dart';
import 'tracking_dialog.dart';
import 'review_screen.dart';
import 'orders_repository.dart';
import 'receipt.dart';
import 'orders_screen.dart';

/// One order, with the actions the viewer's side may take at this stage. The server decides what is allowed;
/// the buttons here only avoid offering things that would be refused.
class OrderDetailScreen extends ConsumerStatefulWidget {
  const OrderDetailScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

class _OrderDetailScreenState extends ConsumerState<OrderDetailScreen> {
  bool _busy = false;
  String? _addressId;
  String? _code;
  String? _method; // how the buyer pays (design BA-11): MTN_MOMO | AIRTEL_MONEY | MPESA | CARD | BANK_TRANSFER
  final _momoNumber = TextEditingController();

  @override
  void dispose() {
    _momoNumber.dispose();
    super.dispose();
  }

  /// A Mobile Money number with its country code, like +256700000000.
  bool get _isMobileMoney => _method == 'MTN_MOMO' || _method == 'AIRTEL_MONEY' || _method == 'MPESA';
  bool get _momoValid => RegExp(r'^\+\d{8,15}$').hasMatch(_momoNumber.text.trim());

  void _toast(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  void _refresh() {
    ref.invalidate(orderDetailProvider(widget.id));
    ref.invalidate(ordersProvider);
  }

  /// Runs one action, refreshing on success and showing a specific message for the errors users can act on.
  Future<T?> _run<T>(Future<T> Function(Dio dio) action) async {
    final l = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      final r = await action(ref.read(dioProvider));
      _refresh();
      return r;
    } on DioException catch (e) {
      final msg = switch (errorCode(e)) {
        'EVIDENCE_REQUIRED' => l.evidenceRequired,
        'DELIVERY_CODE_INVALID' => l.codeInvalid,
        'ESCROW_FROZEN' => l.disputeBanner,
        _ => l.saveFailed,
      };
      if (mounted) _toast(msg);
      _refresh();
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<String?> _ask(String title, String label, {int minLength = 1, bool numeric = false, int? maxLength}) {
    final l = AppLocalizations.of(context);
    final c = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text(title),
        content: TextField(
          controller: c,
          autofocus: true,
          maxLength: maxLength,
          maxLines: numeric ? 1 : 3,
          keyboardType: numeric ? TextInputType.number : TextInputType.multiline,
          decoration: InputDecoration(labelText: label),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d), child: Text(l.cancel)),
          FilledButton(onPressed: () => c.text.trim().length >= minLength ? Navigator.pop(d, c.text.trim()) : null, child: Text(l.submit)),
        ],
      ),
    );
  }

  /// FR-ORD-09: before the buyer confirms, ask the server what cancelling does and say the exact refund.
  Future<String> _cancelTitle(String status, List<Json>? currencies) async {
    final l = AppLocalizations.of(context);
    if (status != 'PAID') return l.cancelOrder;
    try {
      final r = await ref.read(dioProvider).get('/orders/${widget.id}/cancel-preview');
      final cur = r.data['currency'] as String;
      final refund = '${r.data['refundMinor']}';
      if (r.data['outcome'] == 'REFUNDED' && refund != '0') return l.cancelRefundAmount(formatMinor(refund, cur, exponentFor(currencies, cur)));
    } catch (_) {
      // Fall through to the general wording; the server still decides the real outcome.
    }
    return l.cancelRefundConfirm;
  }

  Future<bool> _confirm(String title) async {
    final l = AppLocalizations.of(context);
    return await showDialog<bool>(
          context: context,
          builder: (d) => AlertDialog(
            title: Text(title),
            actions: [
              TextButton(onPressed: () => Navigator.pop(d, false), child: Text(l.cancel)),
              FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(l.confirm)),
            ],
          ),
        ) ??
        false;
  }

  Future<void> _pay() async {
    final l = AppLocalizations.of(context);
    final r = await _run((dio) => dio.post('/orders/${widget.id}/pay', data: {'addressId': _addressId, 'method': _method, if (_isMobileMoney) 'phone': _momoNumber.text.trim()}, options: idempotent()));
    if (r == null) return;
    // Demonstration mode confirms the payment at once; otherwise the gateway's page finishes it.
    if (r.data['demo'] == true) {
      if (mounted) _toast(l.demoPaid);
      return;
    }
    final url = r.data['checkoutUrl'] as String?;
    if (url != null) await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  }

  Future<void> _showCode() async {
    final r = await _run((dio) => dio.get('/orders/${widget.id}/delivery-code'));
    if (r != null && mounted) setState(() => _code = r.data['code'] as String?);
  }

  Future<void> _review() async {
    final l = AppLocalizations.of(context);
    final sent = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => ReviewScreen(orderId: widget.id)));
    ref.invalidate(orderReviewProvider(widget.id));
    if (sent == true && mounted) _toast(l.reviewThanks);
  }

  Widget _reviews(AppLocalizations l, Json o) {
    final rv = ref.watch(orderReviewProvider(widget.id)).valueOrNull;
    if (rv == null) return const SizedBox.shrink();
    Widget line(String title, Map? r) => r == null ? const SizedBox.shrink() : ListTile(
          dense: true,
          contentPadding: EdgeInsets.zero,
          title: Text('$title · ${'★' * (r['rating'] as int)}'),
          subtitle: (r['comment'] as String?)?.isNotEmpty == true ? Text(r['comment'] as String) : null,
        );
    final theirs = rv['theirs'] as Map?;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Divider(height: 32),
      if (rv['canReview'] == true) FilledButton.icon(onPressed: _busy ? null : _review, icon: const Icon(Icons.star_outline), label: Text(l.rateOrder)),
      line(l.yourReview, rv['mine'] as Map?),
      line(l.theirReview, theirs),
      if ((theirs?['reply'] as String?)?.isNotEmpty == true) Padding(padding: const EdgeInsets.only(left: 0, bottom: 6), child: Text('${l.reviewTheirReply}: ${theirs!['reply']}', style: Theme.of(context).textTheme.bodySmall)),
      if (rv['canReply'] == true && theirs != null)
        OutlinedButton.icon(
          onPressed: _busy ? null : () async {
            final text = await _ask(l.reviewReply, l.reviewReplyHint, minLength: 2, maxLength: 1000);
            if (text == null) return;
            await _run((dio) => dio.post('/reviews/${theirs['id']}/reply', data: {'reply': text}));
            ref.invalidate(orderReviewProvider(widget.id));
            if (mounted) _toast(l.reviewReplySent);
          },
          icon: const Icon(Icons.reply_outlined),
          label: Text(l.reviewReply),
        ),
      if (rv['mine'] != null && rv['theirs'] == null) Text(l.reviewBlindHint, style: Theme.of(context).textTheme.bodySmall),
    ]);
  }

  /// Opens the PDF receipt (buyer) or sale statement (provider) in the device's viewer.
  Future<void> _receipt() async {
    final l = AppLocalizations.of(context);
    setState(() => _busy = true);
    final ok = await openReceipt(ref, widget.id);
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) _toast(l.receiptFailed);
  }

  Future<void> _dispute() async {
    final l = AppLocalizations.of(context);
    final reason = await _ask(l.reportProblem, l.problemReason, minLength: 10, maxLength: 2000);
    if (reason == null) return;
    await _run((dio) => dio.post('/orders/${widget.id}/dispute', data: {'reason': reason}, options: idempotent()));
  }

  Future<void> _ship() async {
    final l = AppLocalizations.of(context);
    final tracking = TextEditingController();
    final carrier = TextEditingController();
    final packages = TextEditingController();
    final weight = TextEditingController();
    final volume = TextEditingController();
    PlatformFile? photo;
    String? mode;
    DateTime? etd;
    DateTime? eta;
    final dayFormat = DateFormat('d MMM yyyy', Localizations.localeOf(context).toString());
    Future<DateTime?> pickDate(BuildContext d, DateTime? current) => showDatePicker(
          context: d,
          initialDate: current ?? DateTime.now(),
          firstDate: DateTime.now().subtract(const Duration(days: 30)),
          lastDate: DateTime.now().add(const Duration(days: 730)),
        );
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, setD) => AlertDialog(
          title: Text(l.markShipped),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              TextField(controller: carrier, decoration: InputDecoration(labelText: l.carrier)),
              TextField(controller: tracking, decoration: InputDecoration(labelText: l.trackingNumber)),
              const SizedBox(height: 12),
              PickDropdown<String>(label: l.shipmentTransport, value: mode, items: [for (final m in const ['AIR', 'SEA', 'ROAD']) (m, shipmentModeLabel(l, m))], onChanged: (v) => setD(() => mode = v)),
              TextField(controller: packages, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: l.shipmentPackages)),
              TextField(controller: weight, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.shipmentWeight)),
              TextField(controller: volume, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: l.shipmentVolume)),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: () async {
                  final p = await pickDate(d, etd);
                  if (p != null) setD(() => etd = p);
                },
                child: Text(etd == null ? l.shipmentDeparture : '${l.shipmentDeparture}: ${dayFormat.format(etd!)}'),
              ),
              OutlinedButton(
                onPressed: () async {
                  final p = await pickDate(d, eta);
                  if (p != null) setD(() => eta = p);
                },
                child: Text(eta == null ? l.shipmentArrival : '${l.shipmentArrival}: ${dayFormat.format(eta!)}'),
              ),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                icon: const Icon(Icons.add_a_photo_outlined),
                label: Text(photo == null ? l.addPhoto : photo!.name, overflow: TextOverflow.ellipsis),
                onPressed: () async {
                  final res = await FilePicker.pickFiles(type: FileType.image, withData: true);
                  if (res != null) setD(() => photo = res.files.single);
                },
              ),
              const SizedBox(height: 8),
              Text(l.evidenceHint, style: Theme.of(d).textTheme.bodySmall),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d, false), child: Text(l.cancel)),
            FilledButton(onPressed: () => Navigator.pop(d, true), child: Text(l.submit)),
          ],
        ),
      ),
    );
    if (ok != true) return;
    final count = int.tryParse(packages.text.trim());
    final kg = double.tryParse(weight.text.trim().replaceAll(',', '.'));
    final cbm = double.tryParse(volume.text.trim().replaceAll(',', '.'));
    await _run((dio) async {
      final key = await _uploadEvidence(dio, photo);
      return dio.post('/orders/${widget.id}/ship', options: idempotent(), data: {
        if (carrier.text.trim().isNotEmpty) 'carrier': carrier.text.trim(),
        if (tracking.text.trim().isNotEmpty) 'trackingNumber': tracking.text.trim(),
        if (key != null) 'evidenceKey': key,
        if (mode != null) 'mode': mode,
        if (count != null && count > 0) 'packages': count,
        if (kg != null && kg >= 0) 'weightKg': double.parse(kg.toStringAsFixed(2)),
        if (cbm != null && cbm >= 0) 'volumeCbm': double.parse(cbm.toStringAsFixed(3)),
        if (etd != null) 'etd': etd!.toUtc().toIso8601String(),
        if (eta != null) 'eta': eta!.toUtc().toIso8601String(),
      });
    });
  }

  /// Records that the goods were bought, then inspected (FR-ORD-02, FR-ORD-05): a note, a photo, or both.
  Future<void> _stage(String stage) async {
    final l = AppLocalizations.of(context);
    final note = TextEditingController();
    PlatformFile? photo;
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, setD) => AlertDialog(
          title: Text(stage == 'PURCHASED' ? l.markPurchased : l.markInspected),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              TextField(controller: note, maxLength: 500, maxLines: 3, decoration: InputDecoration(labelText: l.stageNote), onChanged: (_) => setD(() {})),
              OutlinedButton.icon(
                icon: const Icon(Icons.add_a_photo_outlined),
                label: Text(photo == null ? l.addPhoto : photo!.name, overflow: TextOverflow.ellipsis),
                onPressed: () async {
                  final res = await FilePicker.pickFiles(type: FileType.image, withData: true);
                  if (res != null) setD(() => photo = res.files.single);
                },
              ),
              const SizedBox(height: 8),
              Text(l.stageEvidenceHint, style: Theme.of(d).textTheme.bodySmall),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d, false), child: Text(l.cancel)),
            FilledButton(onPressed: note.text.trim().isEmpty && photo == null ? null : () => Navigator.pop(d, true), child: Text(l.submit)),
          ],
        ),
      ),
    );
    if (ok != true) return;
    await _run((dio) async {
      final key = await _uploadEvidence(dio, photo);
      return dio.post('/orders/${widget.id}/stage', options: idempotent(), data: {
        'stage': stage,
        if (note.text.trim().isNotEmpty) 'note': note.text.trim(),
        if (key != null) 'evidenceKey': key,
      });
    });
  }

  /// FR-ORD-11: choose other orders with the same provider to be shipped together with this one.
  Future<void> _group(Json o) async {
    final l = AppLocalizations.of(context);
    final all = await ref.read(ordersProvider.future);
    final candidates = [
      for (final x in all)
        if (x['id'] != o['id'] && x['role'] == 'BUYER' && x['providerId'] == o['providerId'] && x['groupId'] == null && ['AWAITING_PAYMENT', 'PAID'].contains(x['status'])) x
    ];
    if (!mounted) return;
    if (candidates.isEmpty) {
      _toast(l.groupNoneAvailable);
      return;
    }
    final chosen = <String>{};
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, setD) => AlertDialog(
          title: Text(l.groupTitle),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l.groupHint, style: Theme.of(d).textTheme.bodySmall),
              for (final c in candidates)
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: chosen.contains(c['id']),
                  onChanged: (v) => setD(() => v == true ? chosen.add(c['id'] as String) : chosen.remove(c['id'])),
                  title: Text((c['title'] as String?) ?? '#${c['reference'] ?? (c['id'] as String).substring(0, 8)}'),
                  subtitle: Text('#${c['reference'] ?? (c['id'] as String).substring(0, 8)}'),
                ),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(d, false), child: Text(l.cancel)),
            FilledButton(onPressed: chosen.isEmpty ? null : () => Navigator.pop(d, true), child: Text(l.groupConfirm)),
          ],
        ),
      ),
    );
    if (ok != true) return;
    await _run((dio) => dio.post('/orders/group', options: idempotent(), data: {'orderIds': [o['id'], ...chosen]}));
    ref.invalidate(ordersProvider);
  }

  Future<String?> _uploadEvidence(Dio dio, PlatformFile? f) => uploadEvidencePhoto(dio, '/orders/${widget.id}/evidence/upload-url', f);

  /// A tracking step (FR-LOG-02): where the parcel is now, a note, and optionally a photo such as the waybill.
  Future<void> _track() async {
    final draft = await askTracking(context);
    if (draft == null) return;
    final path = '/orders/${widget.id}/tracking';
    await _run((dio) async {
      try {
        final key = await _uploadEvidence(dio, draft.photo);
        return await dio.post(path, data: trackingBody(draft, key));
      } on DioException catch (e) {
        if (!isOffline(e)) rethrow;
        // No signal (NFR-USA-02): keep the step on the phone; it is posted, with the time it happened, when back online.
        await keepTrackingOffline(ref.read(offlineQueueProvider), path, draft);
        if (mounted) _toast(AppLocalizations.of(context).trackingKeptOffline);
        return null;
      }
    });
  }

  // Hidden from screenshots, screen recording and the recent-apps preview while open (MASVS-PLATFORM).
  @override
  Widget build(BuildContext context) => SecureScreen(child: _buildContent(context));

  Widget _buildContent(BuildContext context) {
    final l = AppLocalizations.of(context);
    final detail = ref.watch(orderDetailProvider(widget.id));
    final currencies = ref.watch(currenciesProvider).value;
    final addresses = ref.watch(addressesProvider);
    final fullId = (detail.valueOrNull?['id'] as String?) ?? widget.id;
    final shortId = (detail.valueOrNull?['reference'] as String?) ?? (fullId.length >= 8 ? fullId.substring(0, 8).toUpperCase() : fullId);
    final headerStatus = detail.valueOrNull?['status'] as String?;

    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(l.orderScreenTitle),
          Text('#$shortId', style: monoStyle(size: 13, color: AppColors.muted)),
        ]),
        actions: [
          if (headerStatus != null) Padding(padding: const EdgeInsets.only(right: 16), child: Center(child: StatusChip(orderStatusLabel(l, headerStatus), orderTone(headerStatus)))),
        ],
      ),
      body: detail.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: _refresh, child: Text(l.retry))),
        data: (o) {
          final status = o['status'] as String;
          final buyer = o['role'] == 'BUYER';
          final cur = o['buyerCurrency'] as String;
          final total = formatMinor('${o['buyerTotalMinor']}', cur, exponentFor(currencies, cur));
          final addr = o['shippingAddress'] as Map?;
          final live = ['PAID', 'SHIPPED', 'DELIVERED'].contains(status);
          final history = [for (final h in o['history'] as List) Map<String, dynamic>.from(h as Map)];
          final evidence = [for (final e in o['evidence'] as List) Map<String, dynamic>.from(e as Map)];
          final shipment = o['shipment'] == null ? null : Map<String, dynamic>.from(o['shipment'] as Map);
          // With a shipment record its timeline carries the photos and every step; the plain evidence rows are only
          // shown for orders shipped before shipment records existed.
          final photos = [if (shipment == null) for (final e in evidence) if (e['photoUrl'] != null) e['photoUrl'] as String];
          // Each tracking update as one line: carrier, number and note, whichever were given.
          final tracking = [
            if (shipment == null)
            for (final e in evidence)
              if ([e['carrier'], e['trackingNumber'], e['note']].any((x) => x != null && '$x'.isNotEmpty)) [e['carrier'], e['trackingNumber'], e['note']].where((x) => x != null && '$x'.isNotEmpty).join(' · '),
          ];
          final addressList = addresses.valueOrNull ?? const <Json>[];
          final chosenAddress = _addressId ?? (addressList.isEmpty ? null : addressList.firstWhere((a) => a['isDefault'] == true, orElse: () => addressList.first)['id'] as String);

          Widget escrow(String title, String body) => NavyCard(
                padding: const EdgeInsets.all(14),
                child: Row(children: [
                  const IconTile(Icons.verified_user_outlined, bg: Color(0x33FFFFFF), fg: Colors.white, size: 42),
                  const SizedBox(width: 12),
                  Expanded(child: Text.rich(TextSpan(style: const TextStyle(fontSize: 14, height: 1.4, color: AppColors.onNavyMuted), children: [TextSpan(text: '$title ', style: const TextStyle(fontWeight: FontWeight.w700, color: Colors.white)), TextSpan(text: body)]))),
                ]),
              );

          // One payment method as a card with its own colour; the whole card is the tap target.
          Widget methodCard(String code, String label, IconData icon, Color bg, Color fg) {
            final on = _method == code;
            return Material(
              color: on ? AppColors.tint : Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: on ? AppColors.primary : AppColors.border, width: on ? 2 : 1)),
              child: InkWell(
                borderRadius: BorderRadius.circular(14),
                onTap: () => setState(() => _method = code),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Row(children: [
                    IconTile(icon, bg: bg, fg: fg, size: 40),
                    const SizedBox(width: 12),
                    Expanded(child: Text(label, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600))),
                    Icon(on ? Icons.radio_button_checked : Icons.radio_button_off, color: on ? AppColors.primary : AppColors.field),
                  ]),
                ),
              ),
            );
          }

          return RefreshIndicator(
            onRefresh: () async => _refresh(),
            child: ListView(padding: const EdgeInsets.all(16), physics: const AlwaysScrollableScrollPhysics(), children: [
              if (o['escrowFrozen'] == true || status == 'DISPUTED') ...[
                Banner12(l.disputeBanner, tone: Tone.bad),
                const SizedBox(height: 8),
                OutlinedButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DisputeScreen(orderId: widget.id))), child: Text(l.viewDispute)),
                const SizedBox(height: 12),
              ],

              // ---- Buyer: checkout (design BA-11) ----
              if (buyer && status == 'AWAITING_PAYMENT') ...[
                PCard(
                  child: Row(children: [
                    const IconTile(Icons.inventory_2_outlined, bg: AppColors.infoTint, fg: AppColors.info),
                    const SizedBox(width: 12),
                    Expanded(child: Text(o['title'] as String? ?? '', style: Theme.of(context).textTheme.titleMedium)),
                  ]),
                ),
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(color: AppColors.orangeTint, borderRadius: BorderRadius.circular(16)),
                  child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                    Text(l.toPay, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17, color: AppColors.orangeText)),
                    const SizedBox(width: 12),
                    Flexible(child: FittedBox(fit: BoxFit.scaleDown, child: Text(total, style: monoStyle(size: 22, weight: FontWeight.w700, color: AppColors.navyDeep)))),
                  ]),
                ),
                const SizedBox(height: 12),
                escrow(l.checkoutEscrowTitle, l.checkoutEscrowBody),
                const SizedBox(height: 16),
                addresses.when(
                  loading: () => const LinearProgressIndicator(),
                  error: (_, __) => TextButton(onPressed: () => ref.invalidate(addressesProvider), child: Text(l.retry)),
                  data: (list) => list.isEmpty
                      ? Banner12(l.addAddressFirst, tone: Tone.warn)
                      : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(l.chooseAddress, style: Theme.of(context).textTheme.labelMedium),
                          const SizedBox(height: 8),
                          Wrap(spacing: 8, runSpacing: 8, children: [
                            for (final a in list) Pill(label: '${a['label']} · ${a['city']}', selected: chosenAddress == a['id'], onTap: () => setState(() => _addressId = a['id'] as String)),
                          ]),
                        ]),
                ),
                const SizedBox(height: 16),
                Text(l.payWith, style: Theme.of(context).textTheme.labelMedium),
                const SizedBox(height: 8),
                methodCard('MTN_MOMO', l.methodMtn, Icons.phone_android, const Color(0xFFFFF3C4), const Color(0xFF8A6A00)),
                const SizedBox(height: 8),
                methodCard('AIRTEL_MONEY', l.methodAirtel, Icons.phone_iphone, AppColors.roseTint, AppColors.rose),
                const SizedBox(height: 8),
                methodCard('MPESA', l.methodMpesa, Icons.smartphone, AppColors.tint, AppColors.primary),
                const SizedBox(height: 8),
                methodCard('CARD', l.methodCard, Icons.credit_card, AppColors.violetTint, AppColors.violet),
                const SizedBox(height: 8),
                methodCard('BANK_TRANSFER', l.methodBank, Icons.account_balance_outlined, AppColors.infoTint, AppColors.info),
                const SizedBox(height: 12),
                if (_method != null && !_isMobileMoney) Text(l.methodHostedHint, style: const TextStyle(fontSize: 14, color: AppColors.muted, height: 1.4)),
                if (_method == null || _isMobileMoney) TextField(
                  controller: _momoNumber,
                  keyboardType: TextInputType.phone,
                  onChanged: (_) => setState(() {}),
                  decoration: InputDecoration(labelText: l.momoNumber, helperText: l.momoHint, errorText: _momoNumber.text.isNotEmpty && !_momoValid ? l.momoInvalid : null),
                ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: _busy || chosenAddress == null || _method == null || (_isMobileMoney && !_momoValid) ? null : () {
                    _addressId = chosenAddress;
                    _pay();
                  },
                  child: Text('${l.payNow} · $total'),
                ),
                const SizedBox(height: 6),
                Text(l.paymentHint, style: const TextStyle(fontSize: 13, color: AppColors.muted)),
                const SizedBox(height: 16),
              ],

              // ---- Buyer: payment confirmed, funds in escrow ----
              if (buyer && status == 'PAID') ...[Banner12('${l.paymentConfirmedTitle}. ${l.paymentConfirmedBody}'), const SizedBox(height: 12)],
              if (buyer && live) ...[escrow(l.escrowHeldTitle, l.escrowHeldBody), const SizedBox(height: 12)],

              OrderTimeline(status: status, history: history),

              if (buyer && (status == 'AWAITING_PAYMENT' || status == 'PAID')) ...[
                const SizedBox(height: 12),
                if ((o['groupMates'] as List?)?.isNotEmpty == true) ...[
                  PCard(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(l.groupShippedWith, style: const TextStyle(fontWeight: FontWeight.w600)),
                      const SizedBox(height: 4),
                      for (final m in o['groupMates'] as List) Text('#${(m as Map)['reference'] ?? (m['id'] as String).substring(0, 8)}', style: monoStyle(size: 13, color: AppColors.muted)),
                      TextButton(onPressed: _busy ? null : () async { await _run((dio) => dio.post('/orders/${widget.id}/ungroup')); ref.invalidate(ordersProvider); }, child: Text(l.groupRemove)),
                    ]),
                  ),
                ] else
                  OutlinedButton.icon(onPressed: _busy ? null : () => _group(o), icon: const Icon(Icons.layers_outlined), label: Text(l.groupTitle)),
              ],
              if (buyer && (status == 'PAID' || status == 'SHIPPED')) ...[
                const SizedBox(height: 12),
                PCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(l.deliveryCode, style: Theme.of(context).textTheme.titleSmall),
                    Text(l.deliveryCodeHint, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
                    const SizedBox(height: 8),
                    _code == null
                        ? OutlinedButton(onPressed: _busy ? null : _showCode, style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)), child: Text(l.showCode))
                        // No copy button: anything on the clipboard can be read by other apps (MASVS-STORAGE-2).
                        : Text(_code!, style: monoStyle(size: 28, weight: FontWeight.w700).copyWith(letterSpacing: 6)),
                  ]),
                ),
              ],

              // ---- The shipment and its timeline (FR-LOG-03) ----
              if (shipment != null) ...[const SizedBox(height: 16), ShipmentSection(shipment: shipment)],

              // ---- Evidence from the provider ----
              if (photos.isNotEmpty || tracking.isNotEmpty) ...[
                const SizedBox(height: 16),
                Eyebrow(l.evidenceFromProvider),
                const SizedBox(height: 8),
                if (photos.isNotEmpty)
                  GridView.count(
                    crossAxisCount: 3,
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    mainAxisSpacing: 8,
                    crossAxisSpacing: 8,
                    children: [for (final url in photos) ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.network(url, fit: BoxFit.cover))],
                  ),
                for (final t in tracking)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                      Text(l.trackingReference, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
                      const SizedBox(width: 12),
                      Flexible(child: Text(t, textAlign: TextAlign.end, style: monoStyle(size: 14))),
                    ]),
                  ),
              ],

              // ---- Buyer: confirm receipt and report an issue ----
              if (buyer && (status == 'PAID' || status == 'SHIPPED' || status == 'DELIVERED')) ...[
                const SizedBox(height: 16),
                if (status == 'DELIVERED')
                  FilledButton(
                    onPressed: _busy ? null : () async {
                      if (await _confirm(l.confirmComplete)) await _run((dio) => dio.post('/orders/${widget.id}/complete', options: idempotent()));
                    },
                    child: Text(l.confirmComplete),
                  )
                else ...[
                  FilledButton(
                    onPressed: status == 'SHIPPED' && !_busy
                        ? () async {
                            if (await _confirm(l.confirmReceived)) await _run((dio) => dio.post('/orders/${widget.id}/deliver', data: {}, options: idempotent()));
                          }
                        : null,
                    child: Text(l.confirmReceived),
                  ),
                  if (status == 'PAID') Padding(padding: const EdgeInsets.only(top: 6), child: Text(l.confirmReceiptHint, style: const TextStyle(fontSize: 13, color: AppColors.muted))),
                ],
              ],
              if (buyer && live) ...[
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: _busy ? null : () async {
                    final reported = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => IssueScreen(orderId: widget.id)));
                    if (reported == true) _refresh();
                  },
                  style: OutlinedButton.styleFrom(foregroundColor: AppColors.error, side: const BorderSide(color: AppColors.error, width: 2)),
                  child: Text(l.reportAnIssue),
                ),
              ],

              // ---- Provider ----
              if (!buyer && addr != null) ...[
                const SizedBox(height: 16),
                Eyebrow(l.shippingTo),
                const SizedBox(height: 8),
                PCard(child: Text([addr['recipient'], addr['phone'], addr['line1'], addr['line2'], addr['city'], addr['region'], addr['postalCode'], addr['countryCode']].where((e) => e != null && '$e'.isNotEmpty).join('\n'))),
              ],
              if (!buyer && status == 'PAID') ...[
                const SizedBox(height: 16),
                if (!history.any((h) => h['toState'] == 'INSPECTION'))
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: OutlinedButton(
                      onPressed: _busy ? null : () => _stage(history.any((h) => h['toState'] == 'PURCHASED') ? 'INSPECTION' : 'PURCHASED'),
                      child: Text(history.any((h) => h['toState'] == 'PURCHASED') ? l.markInspected : l.markPurchased),
                    ),
                  ),
                OutlinedButton(onPressed: _busy ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CarrierScreen(orderId: widget.id))), child: Text(l.carrierFind)),
                const SizedBox(height: 10),
                FilledButton(onPressed: _busy ? null : _ship, child: Text(l.markShipped)),
              ],
              if (!buyer && status == 'SHIPPED') ...[
                const SizedBox(height: 16),
                OutlinedButton(onPressed: _busy ? null : _track, child: Text(l.addTrackingUpdate)),
                const SizedBox(height: 10),
                FilledButton(
                  onPressed: _busy ? null : () async {
                    final code = await _ask(l.enterDeliveryCode, l.deliveryCode, minLength: 6, numeric: true, maxLength: 6);
                    if (code != null) await _run((dio) => dio.post('/orders/${widget.id}/deliver', data: {'code': code}, options: idempotent()));
                  },
                  child: Text(l.enterDeliveryCode),
                ),
              ],
              if (!buyer && live) TextButton(onPressed: _busy ? null : _dispute, child: Text(l.reportProblem)),

              // ---- Both ----
              if (status == 'AWAITING_PAYMENT' || status == 'PAID')
                TextButton(
                  onPressed: _busy ? null : () async {
                    if (await _confirm(await _cancelTitle(status, currencies))) {
                      await _run((dio) => dio.post('/orders/${widget.id}/cancel', data: {}, options: idempotent()));
                    }
                  },
                  style: TextButton.styleFrom(foregroundColor: AppColors.error),
                  child: Text(l.cancelOrder),
                ),
              if (o['paidAt'] != null)
                TextButton.icon(
                  onPressed: _busy ? null : _receipt,
                  icon: const Icon(Icons.receipt_long_outlined),
                  label: Text(buyer ? l.downloadReceipt : l.downloadStatement),
                ),

              if (status == 'COMPLETED') _reviews(l, o),
            ]),
          );
        },
      ),
    );
  }
}
