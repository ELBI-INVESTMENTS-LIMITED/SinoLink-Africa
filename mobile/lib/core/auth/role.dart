/// Server-assigned role. The client only uses it to choose which views to show;
/// the server remains the authority for every permission (BRL-04).
enum Role {
  buyerIndividual('BUYER_INDIVIDUAL'),
  buyerBusiness('BUYER_BUSINESS'),
  agent('AGENT'),
  supplier('SUPPLIER'),
  logistics('LOGISTICS');

  const Role(this.wire);
  final String wire;

  bool get isBuyer => this == buyerIndividual || this == buyerBusiness;
  bool get isProvider => !isBuyer;

  /// Chinese UI is offered to provider roles only (NFR-USA-01).
  bool get allowsChinese => isProvider;

  /// Returns null for unknown values, including admin roles, which must not use the mobile app.
  static Role? parse(String? value) {
    for (final r in Role.values) {
      if (r.wire == value) return r;
    }
    return null;
  }
}
