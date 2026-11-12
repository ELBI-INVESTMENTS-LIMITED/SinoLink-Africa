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

/// The roles that belong in an app: the Buyer app is for buyers, the Partner app for agents, suppliers and logistics
/// partners (design BA-02, PA-02). With no flavour every role is allowed.
List<Role> rolesForApp(String? flavor) => switch (flavor) {
      'buyer' => [for (final r in Role.values) if (r.isBuyer) r],
      'partner' => [for (final r in Role.values) if (r.isProvider) r],
      _ => Role.values,
    };

bool roleBelongsInApp(Role role, String? flavor) => rolesForApp(flavor).contains(role);
