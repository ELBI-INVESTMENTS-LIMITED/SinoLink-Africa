import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/api/presigned_upload.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import 'issue_screen.dart';

/// The dispute on an order as either side sees it (FR-DSP-01): what was raised, every response with its photos,
/// the decision once there is one, and, while it is open, a form to add a response.
final disputeProvider = FutureProvider.autoDispose.family<Json, String>((ref, orderId) async {
  final r = await ref.watch(dioProvider).get('/orders/$orderId/dispute');
  return Map<String, dynamic>.from(r.data as Map);
});

const _maxPhotos = 5;

class DisputeScreen extends ConsumerStatefulWidget {
  const DisputeScreen({super.key, required this.orderId});
  final String orderId;

  @override
  ConsumerState<DisputeScreen> createState() => _DisputeScreenState();
}

class _DisputeScreenState extends ConsumerState<DisputeScreen> {
  final _form = GlobalKey<FormState>();
  final _text = TextEditingController();
  final _photos = <PlatformFile>[];
  bool _busy = false;
  bool _failed = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    final res = await FilePicker.pickFiles(type: FileType.image, withData: true, allowMultiple: true);
    if (res == null) return;
    setState(() => _photos.addAll(res.files.where((f) => f.bytes != null && contentTypeFor(f.name) != null).take(_maxPhotos - _photos.length)));
  }

  Future<void> _send(String disputeId) async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _failed = false;
    });
    final dio = ref.read(dioProvider);
    try {
      final keys = <String>[];
      for (final f in _photos) {
        final type = contentTypeFor(f.name)!;
        final r = await dio.post('/disputes/$disputeId/evidence/upload-url', data: {'contentType': type, 'sizeBytes': f.size});
        await uploadPresigned(upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: f.bytes!, filename: f.name, contentType: type);
        keys.add(r.data['key'] as String);
      }
      await dio.post('/disputes/$disputeId/respond', data: {'body': _text.text.trim(), if (keys.isNotEmpty) 'photoKeys': keys}, options: idempotent());
      _text.clear();
      _photos.clear();
      ref.invalidate(disputeProvider(widget.orderId));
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
    final detail = ref.watch(disputeProvider(widget.orderId));
    String side(String s, String you) => s == you ? l.disputeSideYou : (s == 'BUYER' ? l.disputeSideBuyer : l.disputeSideProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l.disputeTitle)),
      body: SafeArea(
        child: detail.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(disputeProvider(widget.orderId)), child: Text(l.retry))),
          data: (d) {
            final open = const ['OPEN', 'UNDER_REVIEW', 'AWAITING_INFO'].contains(d['status']);
            final infoRequest = d['infoRequest'] as String?;
            final percent = (d['buyerPercent'] as num?)?.toInt();
            final you = d['you'] as String;
            final responses = [for (final r in d['responses'] as List) Map<String, dynamic>.from(r as Map)];
            final when = DateFormat('d MMM, HH:mm', locale);
            return RefreshIndicator(
              onRefresh: () async => ref.refresh(disputeProvider(widget.orderId).future),
              child: ListView(padding: const EdgeInsets.all(16), physics: const AlwaysScrollableScrollPhysics(), children: [
                if (open) Banner12(l.disputeBanner, tone: Tone.bad) else Banner12(d['outcome'] == 'REFUND' ? l.disputeDecisionRefund : d['outcome'] == 'SPLIT' ? l.disputeDecisionSplit(percent ?? 0, 100 - (percent ?? 0)) : l.disputeDecisionRelease, tone: Tone.info),
                if (d['status'] == 'AWAITING_INFO' && infoRequest != null) ...[const SizedBox(height: 8), Banner12(l.disputeInfoRequested(infoRequest), tone: Tone.warn)],
                if (d['status'] == 'UNDER_REVIEW') ...[const SizedBox(height: 8), Banner12(l.disputeUnderReview, tone: Tone.info)],
                const SizedBox(height: 12),
                PCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Eyebrow(disputeCategoryLabel(l, d['category'] as String)),
                    const SizedBox(height: 4),
                    Text(d['openedBy'] == 'BUYER' ? l.disputeRaisedByBuyer : l.disputeRaisedByProvider, style: const TextStyle(fontSize: 13, color: AppColors.muted)),
                    const SizedBox(height: 8),
                    Text(d['reason'] as String),
                  ]),
                ),
                const SizedBox(height: 16),
                if (responses.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(l.disputeNoResponses, style: const TextStyle(color: AppColors.muted))),
                for (final r in responses) ...[
                  PCard(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${side(r['from'] as String, you)} · ${when.format(DateTime.parse(r['createdAt'] as String).toLocal())}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppColors.muted)),
                      const SizedBox(height: 6),
                      Text(r['body'] as String),
                      if ((r['photos'] as List).isNotEmpty) ...[
                        const SizedBox(height: 10),
                        Wrap(spacing: 8, runSpacing: 8, children: [
                          for (final url in r['photos'] as List)
                            ClipRRect(
                              borderRadius: BorderRadius.circular(8),
                              child: Image.network(url as String, width: 88, height: 88, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox(width: 88, height: 88, child: Icon(Icons.broken_image_outlined))),
                            ),
                        ]),
                      ],
                    ]),
                  ),
                  const SizedBox(height: 10),
                ],
                const SizedBox(height: 6),
                if (!open) Text(l.disputeClosedNote, style: const TextStyle(color: AppColors.muted)),
                if (open)
                  Form(
                    key: _form,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      LabeledField(label: l.disputeRespondTitle, controller: _text, maxLines: 4, maxLength: 2000, hint: l.disputeRespondHint, validator: (v) => (v ?? '').trim().length < 10 ? l.tooShort : null),
                      const SizedBox(height: 8),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        for (final f in _photos) InputChip(label: Text(f.name, overflow: TextOverflow.ellipsis), onDeleted: _busy ? null : () => setState(() => _photos.remove(f))),
                      ]),
                      if (_photos.length < _maxPhotos)
                        Align(alignment: Alignment.centerLeft, child: TextButton.icon(onPressed: _busy ? null : _pick, icon: const Icon(Icons.add_a_photo_outlined), label: Text(l.disputeAddPhotos))),
                      if (_failed) Padding(padding: const EdgeInsets.only(top: 6), child: Text(l.saveFailed, style: const TextStyle(color: AppColors.error, fontSize: 14, fontWeight: FontWeight.w600))),
                      const SizedBox(height: 12),
                      FilledButton(
                        onPressed: _busy ? null : () => _send(d['id'] as String),
                        child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.disputeSendResponse),
                      ),
                    ]),
                  ),
              ]),
            );
          },
        ),
      ),
    );
  }
}
