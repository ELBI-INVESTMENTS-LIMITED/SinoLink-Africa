import 'package:flutter/material.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';

/// What the buyer would pay in total, worked out from the figures they type in.
class LandedCost {
  const LandedCost({required this.goods, required this.freight, required this.other, required this.dutyAmount, required this.total});
  final double goods;
  final double freight;
  final double other;

  /// Import duty and VAT, charged on goods plus freight (the usual customs value, CIF).
  final double dutyAmount;
  final double total;

  static LandedCost of({double goods = 0, double freight = 0, double other = 0, double dutyPercent = 0}) {
    final duty = (goods + freight) * dutyPercent / 100;
    return LandedCost(goods: goods, freight: freight, other: other, dutyAmount: duty, total: goods + freight + other + duty);
  }
}

/// Landed-cost estimate (buyer tool): product, shipping, other fees and duty in one total. It uses only the numbers the
/// buyer gives, so nothing here is a quote; the real figures come from the provider's quotation.
class LandedCostScreen extends StatefulWidget {
  const LandedCostScreen({super.key, this.currency = 'USD'});
  final String currency;

  @override
  State<LandedCostScreen> createState() => _LandedCostScreenState();
}

class _LandedCostScreenState extends State<LandedCostScreen> {
  final _goods = TextEditingController();
  final _freight = TextEditingController();
  final _other = TextEditingController();
  final _duty = TextEditingController();

  @override
  void dispose() {
    for (final c in [_goods, _freight, _other, _duty]) {
      c.dispose();
    }
    super.dispose();
  }

  double _n(TextEditingController c) => double.tryParse(c.text.trim().replaceAll(',', '')) ?? 0;

  String _money(double v) {
    final fixed = v.toStringAsFixed(2);
    final parts = fixed.split('.');
    final whole = parts[0].replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
    return '${widget.currency} $whole.${parts[1]}';
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final r = LandedCost.of(goods: _n(_goods), freight: _n(_freight), other: _n(_other), dutyPercent: _n(_duty));
    Widget field(TextEditingController c, String label, IconData icon, Color bg, Color fg, {String? suffix}) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: Row(children: [
            IconTile(icon, bg: bg, fg: fg),
            const SizedBox(width: 12),
            Expanded(
              child: TextField(
                controller: c,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                onChanged: (_) => setState(() {}),
                decoration: InputDecoration(labelText: label, suffixText: suffix),
              ),
            ),
          ]),
        );
    return Scaffold(
      appBar: AppBar(title: Text(l.landedTitle)),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(l.landedIntro, style: const TextStyle(color: AppColors.muted, height: 1.4)),
        const SizedBox(height: 16),
        field(_goods, '${l.landedGoods} (${widget.currency})', Icons.inventory_2_outlined, AppColors.infoTint, AppColors.info),
        field(_freight, '${l.landedFreight} (${widget.currency})', Icons.local_shipping_outlined, AppColors.orangeTint, AppColors.orangeText),
        field(_other, '${l.landedOther} (${widget.currency})', Icons.receipt_long_outlined, AppColors.violetTint, AppColors.violet),
        field(_duty, l.landedDuty, Icons.account_balance_outlined, AppColors.tint, AppColors.primary, suffix: '%'),
        const SizedBox(height: 4),
        NavyCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(l.landedTotal, style: const TextStyle(color: AppColors.onNavyMuted, fontWeight: FontWeight.w600)),
            const SizedBox(height: 4),
            Text(_money(r.total), key: const Key('landed-total'), style: monoStyle(size: 28, color: Colors.white, weight: FontWeight.w700)),
            if (r.dutyAmount > 0) ...[
              const SizedBox(height: 6),
              Text('${l.landedDuty}: ${_money(r.dutyAmount)}', style: monoStyle(size: 14, color: AppColors.orange)),
            ],
          ]),
        ),
        const SizedBox(height: 12),
        Text(l.landedNote, style: const TextStyle(fontSize: 13, color: AppColors.muted, height: 1.4)),
      ]),
    );
  }
}
