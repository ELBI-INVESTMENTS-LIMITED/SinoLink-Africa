import 'package:dio/dio.dart';

typedef PageDecoder<T> = List<T> Function(dynamic data);

Future<List<T>> fetchCursorPages<T>(
  Dio dio,
  String path, {
  int pageSize = 50,
  Map<String, dynamic>? queryParameters,
  required PageDecoder<T> decode,
}) async {
  final items = <T>[];
  String? cursor;
  for (var page = 0; page < 20; page++) {
    final params = <String, dynamic>{...?queryParameters, 'limit': pageSize};
    if (cursor != null) params['cursor'] = cursor;
    final response = await dio.get(path, queryParameters: params);
    final data = response.data as Map;
    items.addAll(decode(data['items']));
    final next = data['next_cursor'];
    if (next is! String || next.isEmpty) break;
    cursor = next;
  }
  return items;
}
