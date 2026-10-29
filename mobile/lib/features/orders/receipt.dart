import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import '../auth/auth_controller.dart';

/// Fetches the PDF receipt (buyer) or sale statement (provider) for an order and opens it in the device's viewer.
/// Returns false if it could not be fetched or opened, so the caller can say so.
Future<bool> openReceipt(WidgetRef ref, String orderId) async {
  try {
    final r = await ref.read(dioProvider).get<List<int>>('/orders/$orderId/receipt', options: Options(responseType: ResponseType.bytes));
    final name = RegExp(r'filename="([^"]+)"').firstMatch(r.headers.value('content-disposition') ?? '')?.group(1) ?? 'receipt-${orderId.substring(0, 8)}.pdf';
    final file = File('${(await getTemporaryDirectory()).path}/$name');
    await file.writeAsBytes(r.data!, flush: true);
    await OpenFilex.open(file.path, type: 'application/pdf');
    return true;
  } catch (_) {
    return false;
  }
}
