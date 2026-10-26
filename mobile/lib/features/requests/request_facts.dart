import 'package:flutter/material.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../profile/profile_repository.dart';
import 'requests_repository.dart';

/// Incoterms a business buyer can name as their preferred trade terms. Must match the API's list.
const tradeTerms = ['EXW', 'FCA', 'FOB', 'CIF', 'CIP', 'DAP', 'DDP'];

/// The delivery and bulk-order details of a request, shown to the buyer and to the providers it was sent to.
/// Rows appear only for what was filled in, so a plain request shows nothing extra.
class RequestFacts extends StatelessWidget {
  const RequestFacts({super.key, required this.request, required this.currencies, this.hideLocationAndDate = false});
  final Json request;
  final List<Json>? currencies;

  /// For screens that already show the city and the date elsewhere.
  final bool hideLocationAndDate;

  String? _text(String key) {
    final v = request[key];
    return v is String && v.trim().isNotEmpty ? v.trim() : null;
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final currency = request['currency'] as String;
    final unit = request['targetUnitPriceMinor'];
    final date = _text('requiredBy');
    final rows = <(String, String)>[
      if (!hideLocationAndDate && _text('destinationCity') != null) (l.destinationCity, _text('destinationCity')!),
      if (!hideLocationAndDate && date != null) (l.requiredByDate, date.substring(0, 10)),
      if (unit != null) (l.targetUnitPrice, formatMinor('$unit', currency, exponentFor(currencies, currency))),
      if (_text('tradeTerms') != null) (l.preferredTradeTerms, _text('tradeTerms')!),
      if (_text('qualityRequirements') != null) (l.qualityRequirements, _text('qualityRequirements')!),
      if (_text('packagingRequirements') != null) (l.packagingRequirements, _text('packagingRequirements')!),
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    final label = Theme.of(context).textTheme.labelMedium;
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        for (final (name, value) in rows)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(name, style: label), Text(value)]),
          ),
      ]),
    );
  }
}
