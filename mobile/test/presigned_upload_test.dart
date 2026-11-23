import 'package:flutter_test/flutter_test.dart';
import 'package:sinolink/core/api/presigned_upload.dart';

void main() {
  test('only accepted file types map to a content type', () {
    expect(contentTypeFor('a.JPG'), 'image/jpeg');
    expect(contentTypeFor('a.png'), 'image/png');
    expect(contentTypeFor('a.gif'), isNull);
  });

  test('PDF is accepted for documents but not for photos', () {
    expect(contentTypeFor('id.pdf'), isNull);
    expect(contentTypeFor('id.pdf', allowPdf: true), 'application/pdf');
  });
}

