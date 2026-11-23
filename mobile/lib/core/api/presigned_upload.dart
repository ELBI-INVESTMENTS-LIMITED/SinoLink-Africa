import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'photo_shrink.dart';

/// Sends a file straight to object storage using the POST policy the API issued.
/// The policy fields must precede the file part, so the file is added last.
Future<void> uploadPresigned({
  required Map<String, dynamic> upload,
  required Uint8List bytes,
  required String filename,
  required String contentType,
}) async {
  final body = await shrinkPhoto(bytes, contentType);
  // Stores that cannot verify POST policies (Cloudflare R2) hand out a signed PUT instead: raw bytes, headers as given.
  if (upload['method'] == 'PUT') {
    final headers = <String, dynamic>{for (final e in ((upload['headers'] as Map?) ?? const {}).entries) e.key as String: e.value};
    await Dio().put(upload['url'] as String, data: Stream.fromIterable([body]), options: Options(headers: {...headers, Headers.contentLengthHeader: body.length}));
    return;
  }
  final form = FormData();
  (upload['fields'] as Map).forEach((k, v) => form.fields.add(MapEntry(k as String, v as String)));
  form.files.add(MapEntry(
    'file',
    MultipartFile.fromBytes(body, filename: filename, contentType: DioMediaType.parse(contentType)),
  ));
  // A bare client: the storage host must never receive our bearer token.
  await Dio().post(upload['url'] as String, data: form);
}

/// Maps a file name to a content type the API accepts, or null if unsupported.
String? contentTypeFor(String filename, {bool allowPdf = false}) {
  final ext = filename.split('.').last.toLowerCase();
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'pdf':
      return allowPdf ? 'application/pdf' : null;
  }
  return null;
}
