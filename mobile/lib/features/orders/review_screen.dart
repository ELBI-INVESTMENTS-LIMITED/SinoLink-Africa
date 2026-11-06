import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';

/// Rate your order (design BA-16): a star rating the buyer has to choose, and an optional comment.
/// No star is pre-selected, so a rating is always a decision.
class ReviewScreen extends ConsumerStatefulWidget {
  const ReviewScreen({super.key, required this.orderId});
  final String orderId;

  @override
  ConsumerState<ReviewScreen> createState() => _ReviewScreenState();
}

class _ReviewScreenState extends ConsumerState<ReviewScreen> {
  final _comment = TextEditingController();
  int _stars = 0;
  int _carrierStars = 0; // optional (FR-LOG-07); only offered when the order used a logistics partner
  bool _carrierOffered = false;
  bool _starsMissing = false;
  bool _busy = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _loadCarrier();
  }

  // Whether to offer the carrier rating. If the lookup fails the form simply stays as the provider-only one.
  Future<void> _loadCarrier() async {
    try {
      final r = await ref.read(dioProvider).get('/orders/${widget.orderId}/review');
      final logistics = r.data is Map ? (r.data as Map)['logistics'] : null;
      if (mounted && logistics is Map && logistics['canRate'] == true) setState(() => _carrierOffered = true);
    } on DioException {
      // keep the provider-only form
    }
  }

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_stars == 0) return setState(() => _starsMissing = true);
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      final text = _comment.text.trim();
      await ref.read(dioProvider).post('/orders/${widget.orderId}/review', options: idempotent(), data: {'rating': _stars, if (text.isNotEmpty) 'comment': text, if (_carrierOffered && _carrierStars > 0) 'logisticsRating': _carrierStars});
      if (mounted) Navigator.of(context).pop(true);
    } on DioException {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    const errorStyle = TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600);
    return Scaffold(
      appBar: AppBar(title: Text(l.rateOrder)),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(l.howWasExperience, style: const TextStyle(fontSize: 16, height: 1.45)),
            const SizedBox(height: 12),
            Row(children: [
              for (var i = 1; i <= 5; i++)
                IconButton(
                  tooltip: l.starLabel(i),
                  constraints: const BoxConstraints(minWidth: 52, minHeight: 52),
                  icon: Icon(i <= _stars ? Icons.star_rounded : Icons.star_outline_rounded, size: 36, color: i <= _stars ? AppColors.amber : AppColors.field),
                  onPressed: () => setState(() {
                    _stars = i;
                    _starsMissing = false;
                  }),
                ),
            ]),
            if (_starsMissing) Text(l.chooseStars, style: errorStyle),
            if (_carrierOffered) ...[
              const SizedBox(height: 16),
              Text(l.rateCarrier, style: const TextStyle(fontSize: 16, height: 1.45)),
              const SizedBox(height: 8),
              Row(children: [
                for (var i = 1; i <= 5; i++)
                  IconButton(
                    tooltip: l.carrierStarLabel(i),
                    constraints: const BoxConstraints(minWidth: 52, minHeight: 52),
                    icon: Icon(i <= _carrierStars ? Icons.star_rounded : Icons.star_outline_rounded, size: 36, color: i <= _carrierStars ? AppColors.amber : AppColors.field),
                    onPressed: () => setState(() => _carrierStars = i),
                  ),
              ]),
            ],
            const SizedBox(height: 12),
            LabeledField(label: l.reviewComment, controller: _comment, maxLines: 3, maxLength: 1000, hint: l.reviewPlaceholder),
            if (_failed) Padding(padding: const EdgeInsets.only(top: 8), child: Text(l.saveFailed, style: errorStyle)),
            const SizedBox(height: 12),
            FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.submitReview)),
          ]),
        ),
      ),
    );
  }
}
