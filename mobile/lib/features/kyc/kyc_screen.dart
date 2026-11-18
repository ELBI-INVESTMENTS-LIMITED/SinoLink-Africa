import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/secure_screen.dart';
import '../../core/api/presigned_upload.dart';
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

  void _toast(String msg) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));

  Future<void> _upload(String docType) async {
    final l = AppLocalizations.of(context);
    final res = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: ['jpg', 'jpeg', 'png', 'pdf'], withData: true);
    final f = res?.files.single;
    if (f == null || f.bytes == null) return;
    final type = contentTypeFor(f.name, allowPdf: true);
    if (type == null) return _toast(l.uploadFailed);
    if (f.size > kMaxDocBytes) return _toast(l.fileTooLarge);
    setState(() => _uploading = docType);
    try {
      final r = await ref.read(dioProvider).post('/kyc/case/documents/upload-url',
          data: {'docType': docType, 'contentType': type, 'sizeBytes': f.size});
      await uploadPresigned(
          upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: f.bytes!, filename: f.name, contentType: type);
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
      await ref.read(dioProvider).post('/kyc/case/submit');
      ref.invalidate(kycCaseProvider);
    } on DioException catch (e) {
      if (mounted) _toast(e.response?.statusCode == 422 ? l.submitIncomplete : l.saveFailed);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  // Identity documents: hidden from screenshots, screen recording and the recent-apps preview while open.
  @override
  Widget build(BuildContext context) => SecureScreen(child: _buildContent(context));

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
          final docs = [for (final d in (c['documents'] as List? ?? [])) Map<String, dynamic>.from(d as Map)];
          final editable = status == 'NOT_STARTED' || status == 'MORE_INFO_REQUESTED' || status == 'REJECTED' || status == 'EXPIRED';
          return ListView(padding: const EdgeInsets.all(20), children: [
            // Buyers may verify too (FR-KYC-09); it is optional for them, so the wording differs from a provider's.
            if (buyer && status == 'NOT_STARTED') ...[Text(l.verificationOptionalBuyer, style: const TextStyle(color: AppColors.muted)), const SizedBox(height: 8)],
            Banner12(status == 'APPROVED' && buyer ? l.verificationApprovedBuyer : _statusText(l, status), tone: statusTone(status)),
            const SizedBox(height: 12),
            for (final item in checklist.value ?? <Json>[])
              _DocTile(
                docType: item['docType'] as String,
                required: item['required'] == true,
                doc: docs.where((d) => d['docType'] == item['docType']).lastOrNull,
                busy: _uploading == item['docType'],
                // A rejected or expired case starts a new version on the first upload, so uploads stay open.
                onUpload: editable && _uploading == null ? () => _upload(item['docType'] as String) : null,
              ),
            const SizedBox(height: 16),
            if (editable)
              FilledButton(
                onPressed: _submitting || docs.isEmpty ? null : _submit,
                child: _submitting
                    ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(l.submitForReview),
              ),
          ]);
        },
      ),
    );
  }
}

/// "business_registration" as "Business registration": checklist names come from the server as codes.
const _docZh = {
  'government_id': '政府身份证件（身份证或护照）',
  'selfie_with_id': '手持证件自拍照',
  'business_licence': '营业执照',
  'payout_proof': '收款账户持有人证明',
  'business_registration': '企业注册证明',
  'transport_licence': '运输或货代许可证',
  'director_id': '法定代表人身份证件',
  'insurance_certificate': '保险证明',
  'tax_certificate': '税务登记证明',
  'national_id': '身份证件',
  'legal_representative_id': '法定代表人身份证件',
  'premises_photos': '经营场所或工厂照片',
  'company_bank_proof': '公司银行账户证明',
};

String docLabel(String code, [String lang = 'en']) {
  if (lang == 'zh' && _docZh.containsKey(code)) return _docZh[code]!;
  final t = code.replaceAll('_', ' ').trim();
  return t.isEmpty ? code : t[0].toUpperCase() + t.substring(1);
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
  const _DocTile({required this.docType, required this.required, required this.doc, required this.busy, required this.onUpload});
  final String docType;
  final bool required;
  final Map<String, dynamic>? doc;
  final bool busy;
  final VoidCallback? onUpload;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final scan = doc?['scanStatus'] as String?;
    final Widget? chip = doc == null ? null : (scan == 'INFECTED' ? StatusChip(l.scanInfected, Tone.bad) : StatusChip(l.uploaded, Tone.ok));
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: PCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(required ? '${docLabel(docType, Localizations.localeOf(context).languageCode)} *' : docLabel(docType, Localizations.localeOf(context).languageCode), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
            if (chip != null) ...[const SizedBox(width: 8), Flexible(child: chip)],
          ]),
          const SizedBox(height: 12),
          OutlinedButton(
            onPressed: busy ? null : onUpload,
            style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
            child: busy ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.upload),
          ),
        ]),
      ),
    );
  }
}
