import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/secure_screen.dart';
import '../../core/api/presigned_upload.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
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
            Card(child: Padding(padding: const EdgeInsets.all(16), child: Text(_statusText(l, status)))),
            const SizedBox(height: 8),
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
    final subtitle = doc == null ? null : (scan == 'INFECTED' ? l.scanInfected : l.uploaded);
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(doc == null ? Icons.description_outlined : Icons.check_circle_outline,
          color: scan == 'INFECTED' ? Theme.of(context).colorScheme.error : null),
      title: Text(required ? '$docType *' : docType),
      subtitle: subtitle == null ? null : Text(subtitle),
      trailing: busy
          ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
          : TextButton(onPressed: onUpload, child: Text(l.upload)),
    );
  }
}
