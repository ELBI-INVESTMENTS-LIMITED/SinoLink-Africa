import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:sinolink/core/api/photo_shrink.dart';

// A noisy picture, so that it does not compress to nothing.
Uint8List _photo(int w, int h, {bool png = false}) {
  final im = img.Image(width: w, height: h);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      im.setPixelRgb(x, y, (x * 7 + y * 13) % 256, (x * 3 + y * 5) % 256, (x * y) % 256);
    }
  }
  return Uint8List.fromList(png ? img.encodePng(im) : img.encodeJpg(im, quality: 100));
}

void main() {
  test('a large photo is scaled to at most 1600 px and gets smaller (NFR-PERF-03)', () async {
    final big = _photo(3000, 2000);
    expect(big.length, greaterThan(shrinkThreshold));
    final out = await shrinkPhoto(big, 'image/jpeg');
    expect(out.length, lessThan(big.length));
    final d = img.decodeJpg(out)!;
    expect(d.width, 1600);
    expect(d.height, 1067);
  });

  test('a small photo, a PDF and an unreadable file are left exactly as they are', () async {
    final small = _photo(100, 100);
    expect(await shrinkPhoto(small, 'image/jpeg'), same(small));
    final pdf = Uint8List(900 * 1024);
    expect(await shrinkPhoto(pdf, 'application/pdf'), same(pdf));
    final junk = Uint8List.fromList(List.filled(900 * 1024, 7));
    expect(await shrinkPhoto(junk, 'image/jpeg'), same(junk));
  });

  test('a PNG stays a PNG', () async {
    final big = _photo(2400, 1800, png: true);
    final out = await shrinkPhoto(big, 'image/png');
    expect(img.decodePng(out), isNotNull);
    expect(out.length, lessThanOrEqualTo(big.length), reason: "never larger than the original");
  });
}
