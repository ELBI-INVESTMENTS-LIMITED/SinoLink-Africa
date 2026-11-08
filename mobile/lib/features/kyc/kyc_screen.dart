import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/secure_screen.dart';
import '../../core/api/presigned_upload.dart';
import '../../core/auth/role.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../profile/profile_repository.dart';

const kMaxDocBytes = 10 * 1024 * 1024;

/// Provider verification (FR-KYC-01..03): upload each checklist document, then submit the case.
class KycScreen extends ConsumerStatefulWidget {
  const KycScreen({super.key});

  @override
  ConsumerState<KycScreen> createState() => _KycScreenState();
}

class _KycScreenState extends ConsumerState<KycScreen> {
  String? _uploading;
  bool _submitting = false;
  final _payoutHolder = TextEditingController();

  @override
  void dispose() {
    _payoutHolder.dispose();
    super.dispose();
  }

  void _toast(String msg) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));

  Future<void> _upload(String docType) async {
    final l = AppLocalizations.of(context);
    final res = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['jpg', 'jpeg', 'png', 'pdf'],
        withData: true);
    final f = res?.files.single;
    if (f == null || f.bytes == null) return;
    final type = contentTypeFor(f.name, allowPdf: true);
    if (type == null) return _toast(l.uploadFailed);
    if (f.size > kMaxDocBytes) return _toast(l.fileTooLarge);
    setState(() => _uploading = docType);
    try {
      final r = await ref.read(dioProvider).post(
          '/kyc/case/documents/upload-url',
          data: {'docType': docType, 'contentType': type, 'sizeBytes': f.size});
      await uploadPresigned(
          upload: Map<String, dynamic>.from(r.data['upload'] as Map),
          bytes: f.bytes!,
          filename: f.name,
          contentType: type);
      ref.invalidate(kycCaseProvider);
    } catch (_) {
      if (mounted) _toast(l.uploadFailed);
    } finally {
      if (mounted) setState(() => _uploading = null);
    }
  }

  Future<void> _submit() async {
    final l = AppLocalizations.of(context);
    setState(() => _submitting = true);
    try {
      await ref.read(dioProvider).post('/kyc/case/submit', data: {
        if (ref.read(authProvider).role == Role.agent &&
            _payoutHolder.text.trim().isNotEmpty)
          'payoutAccountHolderName': _payoutHolder.text.trim(),
      });
      ref.invalidate(kycCaseProvider);
    } on DioException catch (e) {
      if (mounted) {
        _toast(
            e.response?.statusCode == 422 ? l.submitIncomplete : l.saveFailed);
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  // Identity documents: hidden from screenshots, screen recording and the recent-apps preview while open.
  @override
  Widget build(BuildContext context) =>
      SecureScreen(child: _buildContent(context));

  Widget _buildContent(BuildContext context) {
    final l = AppLocalizations.of(context);
    final kycCase = ref.watch(kycCaseProvider);
    final checklist = ref.watch(kycChecklistProvider);
    final buyer = ref.watch(authProvider).role?.isBuyer ?? false;

    return Scaffold(
      appBar: AppBar(title: Text(l.verification)),
      body: kycCase.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(
          child: TextButton(
            onPressed: () {
              ref.invalidate(kycCaseProvider);
              ref.invalidate(kycChecklistProvider);
            },
            child: Text(l.retry),
          ),
        ),
        data: (c) {
          final status = c['status'] as String? ?? 'NOT_STARTED';
          final docs = [
            for (final d in (c['documents'] as List? ?? []))
              Map<String, dynamic>.from(d as Map)
          ];
          final phoneVerified = c['phoneVerified'] == true;
          final editable = status == 'NOT_STARTED' ||
              status == 'MORE_INFO_REQUESTED' ||
              status == 'REJECTED' ||
              status == 'EXPIRED';
          if (_payoutHolder.text.isEmpty) {
            _payoutHolder.text = c['payoutAccountHolderName'] as String? ?? '';
          }
          return ListView(padding: const EdgeInsets.all(20), children: [
            // Buyers may verify too (FR-KYC-09); it is optional for them, so the wording differs from a provider's.
            if (buyer && status == 'NOT_STARTED') ...[Text(l.verificationOptionalBuyer, style: const TextStyle(color: AppColors.muted)), const SizedBox(height: 8)],
            Banner12(status == 'APPROVED' && buyer ? l.verificationApprovedBuyer : _statusText(l, status), tone: statusTone(status)),
            const SizedBox(height: 12),
            for (final item in checklist.value ?? <Json>[])
              _DocTile(
                docType:
                    (Localizations.localeOf(context).languageCode == 'zh' &&
                            item['labelZh'] != null
                        ? item['labelZh']
                        : item['docType']) as String,
                required: item['required'] == true,
                doc: docs
                    .where((d) => d['docType'] == item['docType'])
                    .lastOrNull,
                verified: item['docType'] == 'PHONE_VERIFICATION' &&
                    phoneVerified,
                busy: _uploading == item['docType'],
                // A rejected or expired case starts a new version on the first upload, so uploads stay open.
                onUpload: editable &&
                        _uploading == null &&
                        item['docType'] != 'PHONE_VERIFICATION' &&
                        !phoneVerified
                    ? () => _upload(item['docType'] as String)
                    : null,
              ),
            const SizedBox(height: 16),
            if (ref.read(authProvider).role == Role.agent && editable) ...[
              TextField(
                controller: _payoutHolder,
                decoration: InputDecoration(
                  labelText:
                      Localizations.localeOf(context).languageCode == 'zh'
                          ? '收款账户持有人姓名'
                          : 'Payout account holder name',
                ),
              ),
              const SizedBox(height: 16),
            ],
            if (editable)
              FilledButton(
                onPressed: _submitting || docs.isEmpty ? null : _submit,
                child: _submitting
                    ? const SizedBox(
                        height: 20,
                        width: 20,
                        child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(l.submitForReview),
              ),
          ]);
        },
      ),
    );
  }
}

/// How the verification status reads at a glance: approved is good, waiting is neutral news, anything the provider must act on stands out.
Tone statusTone(String s) => switch (s) {
      'APPROVED' => Tone.ok,
      'SUBMITTED' || 'UNDER_REVIEW' => Tone.info,
      'MORE_INFO_REQUESTED' => Tone.warn,
      'REJECTED' || 'EXPIRED' => Tone.bad,
      _ => Tone.mute,
    };

String _statusText(AppLocalizations l, String s) => switch (s) {
      'SUBMITTED' => l.verificationSubmitted,
      'UNDER_REVIEW' => l.verificationUnderReview,
      'MORE_INFO_REQUESTED' => l.verificationMoreInfo,
      'APPROVED' => l.verificationApproved,
      'REJECTED' => l.verificationRejected,
      'EXPIRED' => l.verificationExpired,
      _ => l.verificationNotStarted,
    };

class _DocTile extends StatelessWidget {
  const _DocTile(
      {required this.docType,
      required this.required,
      required this.doc,
      required this.verified,
      required this.busy,
      required this.onUpload});
  final String docType;
  final bool required;
  final Map<String, dynamic>? doc;
  final bool verified;
  final bool busy;
  final VoidCallback? onUpload;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final scan = doc?['scanStatus'] as String?;
    final chip = verified
        ? StatusChip(l.uploaded, Tone.ok)
        : doc == null
        ? StatusChip(l.todoChip, Tone.mute)
        : (scan == 'INFECTED'
            ? StatusChip(l.scanInfected, Tone.bad)
            : StatusChip(l.uploaded, Tone.ok));
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: PCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
                child: Text(required ? '$docType *' : docType,
                    style: const TextStyle(
                        fontWeight: FontWeight.w700, fontSize: 16))),
            const SizedBox(width: 8),
            Flexible(child: chip),
          ]),
          const SizedBox(height: 12),
          OutlinedButton(
            onPressed: busy ? null : onUpload,
            style: OutlinedButton.styleFrom(
                minimumSize: const Size.fromHeight(44)),
            child: busy
                ? const SizedBox(
                    height: 18,
                    width: 18,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : Text(l.upload),
          ),
        ]),
      ),
    );
  }
}
