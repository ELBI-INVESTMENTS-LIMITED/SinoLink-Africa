import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';

/// What can go wrong with an order, in plain words (design BA-17).
enum IssueKind { notDelivered, damaged, notAsDescribed, wrongItem, other }

String issueLabel(AppLocalizations l, IssueKind k) => switch (k) {
      IssueKind.notDelivered => l.issueNotDelivered,
      IssueKind.damaged => l.issueDamaged,
      IssueKind.notAsDescribed => l.issueNotAsDescribed,
      IssueKind.wrongItem => l.issueWrongItem,
      IssueKind.other => l.issueOther,
    };

/// The server's category for each choice (FR-DSP).
String issueCategory(IssueKind k) => switch (k) {
      IssueKind.notDelivered => 'LATE_OR_NO_DELIVERY',
      IssueKind.damaged => 'DAMAGED_IN_TRANSIT',
      IssueKind.notAsDescribed => 'NOT_AS_DESCRIBED',
      IssueKind.wrongItem => 'WRONG_OR_MISSING',
      IssueKind.other => 'OTHER',
    };

/// A stored dispute category in words; unknown values read as "something else".
String disputeCategoryLabel(AppLocalizations l, String category) => switch (category) {
      'LATE_OR_NO_DELIVERY' => l.issueNotDelivered,
      'DAMAGED_IN_TRANSIT' => l.issueDamaged,
      'NOT_AS_DESCRIBED' => l.issueNotAsDescribed,
      'WRONG_OR_MISSING' => l.issueWrongItem,
      'UNAUTHORISED_CHARGE' => l.issueUnauthorised,
      'PROVIDER_UNRESPONSIVE' => l.issueUnresponsive,
      _ => l.issueOther,
    };

/// The text sent to the server: the category the buyer picked, then what they wrote.
String issueReason(AppLocalizations l, IssueKind kind, String description) => '${issueLabel(l, kind)}: ${description.trim()}';

/// Report an issue (design BA-17): choose what went wrong, describe it, and be told what happens next.
/// Opening a dispute freezes the release of the escrowed money until an administrator decides.
class IssueScreen extends ConsumerStatefulWidget {
  const IssueScreen({super.key, required this.orderId});
  final String orderId;

  @override
  ConsumerState<IssueScreen> createState() => _IssueScreenState();
}

class _IssueScreenState extends ConsumerState<IssueScreen> {
  final _form = GlobalKey<FormState>();
  final _text = TextEditingController();
  IssueKind? _kind;
  bool _kindMissing = false;
  bool _busy = false;
  bool _failed = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    final valid = _form.currentState!.validate();
    setState(() => _kindMissing = _kind == null);
    if (!valid || _kind == null) return;
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      await ref.read(dioProvider).post('/orders/${widget.orderId}/dispute', data: {'reason': issueReason(l, _kind!, _text.text), 'category': issueCategory(_kind!)}, options: idempotent());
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
      appBar: AppBar(title: Text(l.reportAnIssue)),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Form(
            key: _form,
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text(l.issueWhatWrong, style: Theme.of(context).textTheme.labelMedium),
              const SizedBox(height: 8),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final k in IssueKind.values)
                  Pill(label: issueLabel(l, k), selected: _kind == k, onTap: () => setState(() {
                        _kind = k;
                        _kindMissing = false;
                      })),
              ]),
              if (_kindMissing) Padding(padding: const EdgeInsets.only(top: 6), child: Text(l.issueChooseCategory, style: errorStyle)),
              const SizedBox(height: 16),
              LabeledField(label: l.issueDescribe, controller: _text, maxLines: 4, maxLength: 1500, validator: (v) => (v ?? '').trim().length < 10 ? l.tooShort : null),
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                decoration: BoxDecoration(color: AppColors.amberTint, borderRadius: BorderRadius.circular(12)),
                child: Text.rich(TextSpan(style: const TextStyle(color: AppColors.amberText, fontSize: 14, height: 1.4), children: [
                  TextSpan(text: '${l.issueNextTitle} ', style: const TextStyle(fontWeight: FontWeight.w700)),
                  TextSpan(text: l.issueNextBody),
                ])),
              ),
              if (_failed) Padding(padding: const EdgeInsets.only(top: 10), child: Text(l.saveFailed, style: errorStyle)),
              const SizedBox(height: 16),
              FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.submitReport)),
            ]),
          ),
        ),
      ),
    );
  }
}
