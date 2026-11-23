import 'package:flutter/material.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../profile/profile_repository.dart' show Json;
import 'orders_screen.dart' show orderStatusLabel;

enum TimelineState { done, current, next }

class TimelineStep {
  const TimelineStep(this.status, this.state, this.at, this.note);
  final String status;
  final TimelineState state;

  /// When the order reached this step, if it has.
  final DateTime? at;
  final String? note;
}

/// The normal life of an order, in order.
const orderPath = ['AWAITING_PAYMENT', 'PAID', 'PURCHASED', 'INSPECTION', 'SHIPPED', 'DELIVERED', 'COMPLETED'];

/// Done, current and upcoming steps (design BA-13). An order that left the normal path (disputed, cancelled, refunded)
/// shows the steps it did reach, then where it ended up.
List<TimelineStep> timelineSteps(String status, List<Json> history) {
  final reached = <String, Json>{};
  for (final h in history) {
    reached.putIfAbsent(h['toState'] as String, () => h);
  }
  DateTime? when(String s) => reached[s] == null ? null : DateTime.tryParse(reached[s]!['createdAt'] as String);
  String? note(String s) => reached[s]?['note'] as String?;

  // Purchased and Inspection are steps inside the paid stage (FR-ORD-02): while the order is paid, the latest one recorded is current.
  var effective = status;
  if (status == 'PAID') {
    if (reached.containsKey('INSPECTION')) {
      effective = 'INSPECTION';
    } else if (reached.containsKey('PURCHASED')) {
      effective = 'PURCHASED';
    }
  }
  final index = orderPath.indexOf(effective);
  if (index >= 0) {
    return [
      for (var i = 0; i < orderPath.length; i++)
        TimelineStep(orderPath[i], i < index ? TimelineState.done : (i == index ? TimelineState.current : TimelineState.next), when(orderPath[i]), note(orderPath[i])),
    ];
  }
  return [
    for (final s in orderPath)
      if (reached.containsKey(s)) TimelineStep(s, TimelineState.done, when(s), note(s)),
    TimelineStep(status, TimelineState.current, when(status), note(status)),
  ];
}

class OrderTimeline extends StatelessWidget {
  const OrderTimeline({super.key, required this.status, required this.history});
  final String status;
  final List<Json> history;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final steps = timelineSteps(status, history);
    return PCard(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
      child: Column(children: [
        for (var i = 0; i < steps.length; i++)
          IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Column(children: [
                _Marker(steps[i].state, bad: steps[i].status == 'DISPUTED'),
                if (i < steps.length - 1)
                  Expanded(child: Container(width: 3, margin: const EdgeInsets.symmetric(vertical: 2), color: steps[i].state == TimelineState.done ? AppColors.primary : AppColors.border)),
              ]),
              const SizedBox(width: 14),
              Expanded(
                child: Container(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: steps[i].state == TimelineState.current ? const EdgeInsets.all(10) : const EdgeInsets.symmetric(vertical: 2),
                  decoration: steps[i].state == TimelineState.current ? BoxDecoration(color: steps[i].status == 'DISPUTED' ? AppColors.errorTint : AppColors.orangeTint, borderRadius: BorderRadius.circular(12)) : null,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(orderStatusLabel(l, steps[i].status), style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: steps[i].state == TimelineState.next ? AppColors.muted : AppColors.text)),
                    if (steps[i].at != null || (steps[i].note?.isNotEmpty ?? false))
                      Text(
                        [if (steps[i].at != null) _stamp(steps[i].at!), if (steps[i].note?.isNotEmpty ?? false) steps[i].note!].join(' · '),
                        style: const TextStyle(fontSize: 14, color: AppColors.muted),
                      ),
                  ]),
                ),
              ),
            ]),
          ),
      ]),
    );
  }

  static String _stamp(DateTime t) {
    final u = t.toLocal();
    String two(int n) => n.toString().padLeft(2, '0');
    return '${u.year}-${two(u.month)}-${two(u.day)} ${two(u.hour)}:${two(u.minute)}';
  }
}

/// Done, current and next differ by shape as well as colour: a tick, a thick ring, a thin ring.
class _Marker extends StatelessWidget {
  const _Marker(this.state, {this.bad = false});
  final TimelineState state;
  final bool bad;

  @override
  Widget build(BuildContext context) => switch (state) {
        TimelineState.done => Container(width: 24, height: 24, decoration: const BoxDecoration(color: AppColors.primary, shape: BoxShape.circle), child: const Icon(Icons.check, size: 16, color: Colors.white)),
        TimelineState.current => Container(
            width: 24,
            height: 24,
            decoration: BoxDecoration(color: bad ? AppColors.errorTint : Colors.white, shape: BoxShape.circle, border: Border.all(color: bad ? AppColors.error : AppColors.orange, width: 4)),
          ),
        TimelineState.next => Container(width: 24, height: 24, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: const Color(0xFFA9B6B0), width: 2))),
      };
}
