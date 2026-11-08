import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:path_provider/path_provider.dart';
import '../api/token_store.dart';

class StoredPhoto {
  const StoredPhoto({
    required this.name,
    required this.contentType,
    required this.bytes,
    this.uploadedId,
  });

  final String name;
  final String contentType;
  final Uint8List bytes;
  final String? uploadedId;
}

class StoredRequestDraft {
  const StoredRequestDraft({
    required this.body,
    required this.photos,
    this.id,
  });

  final Map<String, dynamic> body;
  final List<StoredPhoto> photos;
  final String? id;
}

class RequestDraftStore {
  RequestDraftStore(this.tokens);
  final TokenStore tokens;

  Future<File?> _file() async {
    Tokens? session;
    try {
      session = await tokens.read().timeout(const Duration(milliseconds: 250));
    } on TimeoutException {
      return null;
    }
    if (session == null) return null;
    final dir = await getApplicationDocumentsDirectory().timeout(
      const Duration(milliseconds: 250),
      onTimeout: () => Directory.systemTemp,
    );
    return File(
        '${dir.path}${Platform.pathSeparator}request-draft-${_key(session.access)}.json');
  }

  String _key(String value) {
    var hash = 2166136261;
    for (final unit in utf8.encode(value)) {
      hash ^= unit;
      hash = (hash * 16777619) & 0x7fffffff;
    }
    return hash.toRadixString(16);
  }

  Future<void> save(StoredRequestDraft draft) async {
    final file = await _file();
    if (file == null) return;
    await file.writeAsString(jsonEncode({
      'id': draft.id,
      'body': draft.body,
      'photos': [
        for (final photo in draft.photos)
          {
            'name': photo.name,
            'contentType': photo.contentType,
            'bytes': base64Encode(photo.bytes),
            'uploadedId': photo.uploadedId,
          }
      ],
    }));
  }

  Future<StoredRequestDraft?> load() async {
    final file = await _file();
    if (file == null || !await file.exists()) return null;
    final value = jsonDecode(await file.readAsString()) as Map<String, dynamic>;
    final body = Map<String, dynamic>.from(value['body'] as Map);
    final photos = [
      for (final raw in (value['photos'] as List? ?? const []))
        StoredPhoto(
          name: raw['name'] as String,
          contentType: raw['contentType'] as String,
          bytes: base64Decode(raw['bytes'] as String),
          uploadedId: raw['uploadedId'] as String?,
        )
    ];
    return StoredRequestDraft(
      id: value['id'] as String?,
      body: body,
      photos: photos,
    );
  }

  Future<void> clear() async {
    final file = await _file();
    if (file != null && await file.exists()) await file.delete();
  }
}
