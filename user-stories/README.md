# User story catalogue

All 34 stories carry forward from `c680df9bc02d6a4fda18912b9bf2e7264666687e`. The reviewed source is Access Control v0.10.4 at `203884baa19f35f92916bfdbd1cffb25a712de20` with its exact [Account Kit v0.17.4 peer](https://github.com/Kevinjohn/oss-adonisjs-account-kit/tree/2de2db24364ef5bbbd4acd5e842b28fece2358d6). The [installation diagnostic](US-ACCESS-22-diagnose-installation.md) checks the version declared in the current manifest against the installed package.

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
| [US-ACCESS-32](US-ACCESS-32-migrate-stored-roles.md)             | Migrate stored roles                              | Operator |
| [US-ACCESS-33](US-ACCESS-33-read-identity-role-maps.md)          | Read identity role maps                           | Current  |
| [US-ACCESS-34](US-ACCESS-34-upgrade-installed-access-control.md) | Upgrade an existing installation                  | Operator |

## Files

- [Template and maintenance rules](TEMPLATE.md)
- [Actors, boundaries and source map](REFERENCE.md)
- [Capability coverage](COVERAGE.md)
- [Decision gaps](GAPS.md)
