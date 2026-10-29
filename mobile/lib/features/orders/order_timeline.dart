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
const orderPath = ['AWAITING_PAYMENT', 'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED'];

/// Done, current and upcoming steps (design BA-13). An order that left the normal path (disputed, cancelled, refunded)
/// shows the steps it did reach, then where it ended up.
List<TimelineStep> timelineSteps(String status, List<Json> history) {
  final reached = <String, Json>{};
  for (final h in history) {
    reached.putIfAbsent(h['toState'] as String, () => h);
  }
  DateTime? when(String s) => reached[s] == null ? null : DateTime.tryParse(reached[s]!['createdAt'] as String);
  String? note(String s) => reached[s]?['note'] as String?;

  final index = orderPath.indexOf(status);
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
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      child: Column(children: [
        for (final s in steps)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 7),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _Marker(s.state, bad: s.status == 'DISPUTED'),
              const SizedBox(width: 14),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(orderStatusLabel(l, s.status), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                  if (s.at != null || (s.note?.isNotEmpty ?? false))
                    Text(
                      [if (s.at != null) _stamp(s.at!), if (s.note?.isNotEmpty ?? false) s.note!].join(' · '),
                      style: const TextStyle(fontSize: 14, color: AppColors.muted),
                    ),
                ]),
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
            decoration: BoxDecoration(color: bad ? AppColors.errorTint : AppColors.infoTint, shape: BoxShape.circle, border: Border.all(color: bad ? AppColors.error : AppColors.info, width: 3)),
          ),
        TimelineState.next => Container(width: 24, height: 24, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: const Color(0xFFA9B6B0), width: 2))),
      };
}
