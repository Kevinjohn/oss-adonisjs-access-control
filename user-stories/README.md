# User story catalogue

Source baseline is Access Control `eb8da8fea705197836201ce02fa07323420e18f5` (v0.9.1) with its declared Account Kit v0.16.0 peer at `354d2c10ce6b8c2fb1125003dab86ccbacbc2328`. The 31 stories cover package actions. Each story records the configuration and host integration its availability depends on.

For issue #263, [US-ACCESS-10](US-ACCESS-10-accept-invitation.md) was rechecked against Access Control prep head `9a0d59ce851aef1c192621db12ef89aa8f089cfb` and Account Kit `a9405ec295f9375bdd28c70644a2abfab6c0794f`; the other stories remain at the catalogue baseline above.

## Index

| Story                                                            | Action                                            | Status   |
| ---------------------------------------------------------------- | ------------------------------------------------- | -------- |
| [US-ACCESS-01](US-ACCESS-01-define-role-matrix.md)               | Declare ordered roles and permission keys         | Current  |
| [US-ACCESS-02](US-ACCESS-02-enter-scoped-route.md)               | Enter an authorized team-scoped route             | Current  |
| [US-ACCESS-03](US-ACCESS-03-add-member.md)                       | Add a member to a scope                           | Current  |
| [US-ACCESS-04](US-ACCESS-04-change-member-role.md)               | Change a member's role                            | Current  |
| [US-ACCESS-05](US-ACCESS-05-change-member-status.md)             | Suspend or restore a membership                   | Current  |
| [US-ACCESS-06](US-ACCESS-06-remove-member.md)                    | Remove a member from a scope                      | Current  |
| [US-ACCESS-07](US-ACCESS-07-leave-scope.md)                      | Leave a scope                                     | Current  |
| [US-ACCESS-08](US-ACCESS-08-transfer-ownership.md)               | Transfer scope ownership                          | Current  |
| [US-ACCESS-09](US-ACCESS-09-invite-member.md)                    | Invite a person to a scope                        | Current  |
| [US-ACCESS-10](US-ACCESS-10-accept-invitation.md)                | Accept a scoped invitation                        | Current  |
| [US-ACCESS-11](US-ACCESS-11-administer-account-identity.md)      | Apply cross-scope identity administration rules   | Current  |
| [US-ACCESS-12](US-ACCESS-12-share-client-permissions.md)         | Send effective membership permissions to a client | Current  |
| [US-ACCESS-13](US-ACCESS-13-integrate-account-lifecycle.md)      | Export membership data with account records       | Current  |
| [US-ACCESS-14](US-ACCESS-14-configure-access-control.md)         | Configure Access Control                          | Operator |
| [US-ACCESS-15](US-ACCESS-15-adopt-existing-memberships.md)       | Adopt existing membership data                    | Operator |
| [US-ACCESS-16](US-ACCESS-16-list-members.md)                     | Review a paginated scope member list              | Current  |
| [US-ACCESS-17](US-ACCESS-17-manage-pending-invitations.md)       | List pending invitations                          | Current  |
| [US-ACCESS-18](US-ACCESS-18-apply-trusted-membership-changes.md) | Grant a membership after application approval     | Current  |
| [US-ACCESS-19](US-ACCESS-19-view-my-memberships.md)              | View scopes I belong to                           | Current  |
| [US-ACCESS-20](US-ACCESS-20-protect-account-deletion.md)         | Protect scope ownership during account deletion   | Current  |
| [US-ACCESS-21](US-ACCESS-21-bootstrap-first-member.md)           | Bootstrap the first member of a scope             | Current  |
| [US-ACCESS-22](US-ACCESS-22-diagnose-installation.md)            | Diagnose the Access Control installation          | Operator |
| [US-ACCESS-23](US-ACCESS-23-resend-invitation.md)                | Resend a pending invitation                       | Current  |
| [US-ACCESS-24](US-ACCESS-24-revoke-invitation.md)                | Revoke a pending invitation                       | Current  |
| [US-ACCESS-25](US-ACCESS-25-delete-scope-memberships.md)         | Remove memberships when deleting a scope          | Current  |
| [US-ACCESS-26](US-ACCESS-26-react-to-membership-changes.md)      | Audit or react to membership changes              | Current  |
| [US-ACCESS-27](US-ACCESS-27-localize-error-responses.md)         | Localise Access Control error responses           | Current  |
| [US-ACCESS-28](US-ACCESS-28-attach-without-provider.md)          | Attach Access Control without the provider        | Operator |
| [US-ACCESS-29](US-ACCESS-29-read-one-membership.md)              | Read one membership                               | Current  |
| [US-ACCESS-30](US-ACCESS-30-authorise-service-operation.md)      | Authorise a service operation                     | Current  |
| [US-ACCESS-31](US-ACCESS-31-resolve-provider-service.md)         | Resolve the application service                   | Current  |

## Files

- [Template and maintenance rules](TEMPLATE.md)
- [Actors, boundaries and source map](REFERENCE.md)
- [Capability coverage](COVERAGE.md)
- [Decision gaps](GAPS.md)
