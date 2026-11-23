import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;

/// Photos from a phone camera are often 3 to 8 MB. Before upload (NFR-PERF-03) an image over [shrinkThreshold] is scaled
/// so its longest side is at most [maxEdge] and re-encoded in the same format, which keeps the content type the upload
/// link was issued for. If anything goes wrong, or the result is not smaller, the original bytes are used.
const shrinkThreshold = 400 * 1024;
const maxEdge = 1600;

Future<Uint8List> shrinkPhoto(Uint8List bytes, String contentType) async {
  if (bytes.length <= shrinkThreshold) return bytes;
  if (contentType != 'image/jpeg' && contentType != 'image/png') return bytes;
  try {
    final out = await compute(_shrink, _Job(bytes, contentType == 'image/png'));
    return out != null && out.length < bytes.length ? out : bytes;
  } catch (_) {
    return bytes;
  }
}

class _Job {
  const _Job(this.bytes, this.png);
  final Uint8List bytes;
  final bool png;
}

Uint8List? _shrink(_Job j) {
  final decoded = img.decodeImage(j.bytes);
  if (decoded == null) return null;
  final oriented = img.bakeOrientation(decoded);
  final longest = oriented.width > oriented.height ? oriented.width : oriented.height;
  final scaled = longest > maxEdge
      ? (oriented.width >= oriented.height ? img.copyResize(oriented, width: maxEdge) : img.copyResize(oriented, height: maxEdge))
      : oriented;
  return j.png ? Uint8List.fromList(img.encodePng(scaled)) : Uint8List.fromList(img.encodeJpg(scaled, quality: 80));
}
