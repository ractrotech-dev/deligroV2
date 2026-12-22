/// What the server said when a privacy request failed. [status] 0: no answer at all.
class PrivacyApiException implements Exception {
  const PrivacyApiException(this.status, this.code);

  final int status;
  final String code;

  @override
  String toString() => 'PrivacyApiException($status, $code)';
}

/// The app's own signed-in client, for `/api/privacy/*`. Each app passes its calls and turns its
/// own error into a [PrivacyApiException].
class PrivacyApi {
  const PrivacyApi({required this.get, required this.post, required this.delete});

  final Future<Map<String, dynamic>> Function(String path) get;
  final Future<Map<String, dynamic>> Function(String path, Map<String, Object?> body) post;
  final Future<Map<String, dynamic>> Function(String path) delete;
}
