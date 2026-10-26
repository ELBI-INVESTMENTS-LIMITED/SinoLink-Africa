import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../chat/chat_screen.dart';
import '../orders/order_detail_screen.dart';
import '../profile/profile_repository.dart' show Json;
import 'requests_repository.dart';

/// Time left on a quotation as the buyer reads it: "2 days 4 hours", "5 hours 10 minutes" or "20 minutes".
String remainingText(AppLocalizations l, Duration left) {
  final d = left.inDays, h = left.inHours % 24, m = left.inMinutes % 60;
  if (d >= 1) return l.durationDaysHours(d, h);
  if (left.inHours >= 1) return l.durationHoursMinutes(left.inHours, m);
  return l.durationMinutes(left.inMinutes < 1 ? 1 : left.inMinutes);
}

void _toast(BuildContext context, String message) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));

String _failureMessage(AppLocalizations l, DioException e) => switch (errorCode(e)) {
      'QUOTATION_CHANGED' => l.quotationChanged,
      'QUOTATION_EXPIRED' => l.quotationExpired,
      _ => l.saveFailed,
    };

void _refresh(WidgetRef ref, String requestId) {
  ref.invalidate(requestDetailProvider(requestId));
  ref.invalidate(requestQuotationsProvider(requestId));
  ref.invalidate(myRequestsProvider);
}

/// Accepts a quotation after the buyer confirms, then takes them to the new order so they can pay.
/// Returns true if the order was created.
Future<bool> acceptQuotation(BuildContext context, WidgetRef ref, {required String requestId, required Json q}) async {
  final l = AppLocalizations.of(context);
  final currencies = ref.read(currenciesProvider).value;
  final total = formatMinor('${q['buyerTotalMinor']}', q['buyerCurrency'] as String, exponentFor(currencies, q['buyerCurrency'] as String));
  final ok = await showDialog<bool>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(l.acceptQuotation),
      content: Text(l.acceptConfirm(total, q['providerName'] as String? ?? '')),
      actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(l.cancel)), FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(l.accept))],
    ),
  );
  if (ok != true || !context.mounted) return false;
  try {
    final r = await ref.read(dioProvider).post('/quotations/${q['id']}/accept', data: {'version': q['version']}, options: idempotent());
    _refresh(ref, requestId);
    if (context.mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => OrderDetailScreen(id: r.data['id'] as String)));
    return true;
  } on DioException catch (e) {
    _refresh(ref, requestId);
    if (context.mounted) _toast(context, _failureMessage(l, e));
    return false;
  }
}

/// Opens the conversation with the provider behind a quotation.
Future<void> messageProvider(BuildContext context, WidgetRef ref, {required String requestId, required Json q}) async {
  final l = AppLocalizations.of(context);
  try {
    final r = await ref.read(dioProvider).post('/threads', data: {'requestId': requestId, 'providerId': q['providerId']});
    if (context.mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(threadId: r.data['id'] as String, title: q['providerName'] as String? ?? l.messages)));
  } on DioException {
    if (context.mounted) _toast(context, l.saveFailed);
  }
}

enum FeedbackKind { changes, reject }

/// Asks the buyer for a comment, then sends it with the decision (FR-QUO-05: a comment is required for both).
/// Returns true if the server accepted it.
Future<bool> sendQuotationFeedback(BuildContext context, WidgetRef ref, {required String requestId, required Json q, required FeedbackKind kind}) async {
  final l = AppLocalizations.of(context);
  final comment = await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (c) => _FeedbackSheet(kind: kind),
  );
  if (comment == null || !context.mounted) return false;
  try {
    await ref.read(dioProvider).post(
      '/quotations/${q['id']}/${kind == FeedbackKind.changes ? 'request-changes' : 'reject'}',
      data: {'version': q['version'], 'comment': comment},
      options: idempotent(),
    );
    _refresh(ref, requestId);
    if (context.mounted) _toast(context, kind == FeedbackKind.changes ? l.changesSent(q['providerName'] as String? ?? l.provider) : l.quotationRejectedDone);
    return true;
  } on DioException catch (e) {
    _refresh(ref, requestId);
    if (context.mounted) _toast(context, errorCode(e) == 'CHANGES_ALREADY_REQUESTED' ? l.changesAskedWait : _failureMessage(l, e));
    return false;
  }
}

class _FeedbackSheet extends StatefulWidget {
  const _FeedbackSheet({required this.kind});
  final FeedbackKind kind;

  @override
  State<_FeedbackSheet> createState() => _FeedbackSheetState();
}

class _FeedbackSheetState extends State<_FeedbackSheet> {
  final _form = GlobalKey<FormState>();
  final _comment = TextEditingController();

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final reject = widget.kind == FeedbackKind.reject;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: Form(
        key: _form,
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(reject ? l.rejectSheetTitle : l.changesSheetTitle, style: displayStyle(20)),
          const SizedBox(height: 12),
          LabeledField(
            label: l.feedbackCommentLabel,
            controller: _comment,
            maxLines: 4,
            maxLength: 1000,
            autofocus: true,
            validator: (v) => (v ?? '').trim().length < 3 ? l.feedbackTooShort : null,
          ),
          if (reject) Padding(padding: const EdgeInsets.only(bottom: 8), child: Banner12(l.rejectWarning, tone: Tone.warn)),
          const SizedBox(height: 8),
          FilledButton(
            onPressed: () {
              if (_form.currentState!.validate()) Navigator.pop(context, _comment.text.trim());
            },
            style: reject ? FilledButton.styleFrom(backgroundColor: AppColors.error) : null,
            child: Text(reject ? l.rejectAction : l.sendChangeRequest),
          ),
          const SizedBox(height: 8),
          TextButton(onPressed: () => Navigator.pop(context), child: Text(l.cancel)),
        ]),
      ),
    );
  }
}
