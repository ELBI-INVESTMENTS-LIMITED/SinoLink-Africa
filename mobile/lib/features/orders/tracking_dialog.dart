import 'package:dio/dio.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../../core/api/presigned_upload.dart';
import '../../core/offline_queue.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'shipment_section.dart';

/// One tracking step as entered (FR-LOG-02): where the parcel is, a note, a place and optionally a photo.
class TrackingDraft {
  const TrackingDraft({required this.note, required this.status, this.location, this.photo});
  final String note;
  final String status;
  final String? location;
  final PlatformFile? photo;
}

/// Asks for a tracking step. Used by the provider on an order and by the logistics partner on a job.
Future<TrackingDraft?> askTracking(BuildContext context) async {
  final l = AppLocalizations.of(context);
  final note = TextEditingController();
  final location = TextEditingController();
  var status = 'IN_TRANSIT';
  PlatformFile? photo;
  final ok = await showDialog<bool>(
    context: context,
    builder: (d) => StatefulBuilder(
      builder: (d, setD) => AlertDialog(
        title: Text(l.addTrackingUpdate),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(l.shipmentWhereNow, style: Theme.of(d).textTheme.labelMedium),
            const SizedBox(height: 6),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final s in trackingStatuses) Pill(label: shipmentStatusLabel(l, s), selected: status == s, onTap: () => setD(() => status = s)),
            ]),
            TextField(controller: location, maxLength: 100, decoration: InputDecoration(labelText: l.shipmentLocation)),
            TextField(controller: note, maxLength: 300, maxLines: 3, decoration: InputDecoration(labelText: l.trackingNote), onChanged: (_) => setD(() {})),
            OutlinedButton.icon(
              icon: const Icon(Icons.add_a_photo_outlined),
              label: Text(photo == null ? l.addPhoto : photo!.name, overflow: TextOverflow.ellipsis),
              onPressed: () async {
                final res = await FilePicker.pickFiles(type: FileType.image, withData: true);
                if (res != null) setD(() => photo = res.files.single);
              },
            ),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d, false), child: Text(l.cancel)),
          FilledButton(onPressed: note.text.trim().length >= 2 ? () => Navigator.pop(d, true) : null, child: Text(l.submit)),
        ],
      ),
    ),
  );
  if (ok != true) return null;
  return TrackingDraft(note: note.text.trim(), status: status, location: location.text.trim().isEmpty ? null : location.text.trim(), photo: photo);
}

/// Sends a chosen photo straight to storage through the upload link at [uploadUrlPath] and returns the key the server
/// will refer to, or null when no photo was chosen.
Future<String?> uploadEvidencePhoto(Dio dio, String uploadUrlPath, PlatformFile? f) async {
  if (f == null || f.bytes == null) return null;
  final type = contentTypeFor(f.name);
  if (type == null) throw DioException(requestOptions: RequestOptions(), message: 'unsupported photo');
  final r = await dio.post(uploadUrlPath, data: {'contentType': type, 'sizeBytes': f.size});
  await uploadPresigned(upload: Map<String, dynamic>.from(r.data['upload'] as Map), bytes: f.bytes!, filename: f.name, contentType: type);
  return r.data['key'] as String;
}

/// With no signal, keeps a tracking step on the phone to be posted to [path] when it is back online. The time it
/// happened goes with it; a photo does not (it can be added once online).
Future<void> keepTrackingOffline(OfflineQueue queue, String path, TrackingDraft t) =>
    queue.addTracking(path, {...trackingBody(t, null), 'occurredAt': DateTime.now().toUtc().toIso8601String()});

/// The request body for a tracking step, with its photo already uploaded.
Map<String, dynamic> trackingBody(TrackingDraft t, String? photoKey) => {
      'note': t.note,
      'status': t.status,
      if (t.location != null) 'location': t.location,
      if (photoKey != null) 'evidenceKey': photoKey,
    };
