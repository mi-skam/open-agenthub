# Run by `setup-dev.sh --with-gitlab` through `gitlab-rails runner -` (docs/dev-gitlab.md).
# setup-dev.sh sends an INPUT hash ahead of this file on stdin, so no value reaches a command line:
#   password       the dev user's password
#   client_id      the stored OAuth client id, empty on the first run
#   client_secret  the stored OAuth client secret, empty on the first run
#   redirect       the hub's OAuth callback
# Prints one line for setup-dev.sh: `existing`, `renewed <secret>` or `created <id> <secret>`.

org = Organizations::Organization.default_organization
admin = User.find_by_username!('root')

user = User.find_by_username('dev')
unless user
  result = Users::CreateService.new(admin,
    username: 'dev', name: 'Dev User', email: 'dev@example.com',
    password: INPUT[:password], password_confirmation: INPUT[:password],
    skip_confirmation: true, organization_id: org.id).execute
  raise "user: #{result.message}" unless result.success?
  user = result.payload[:user]
end

unless Project.find_by_full_path('dev/sandbox')
  project = Projects::CreateService.new(user,
    name: 'sandbox', path: 'sandbox', namespace_id: user.namespace.id,
    initialize_with_readme: true, organization_id: org.id).execute
  raise "project: #{project.errors.full_messages}" unless project.persisted?
end

# Looked up by the stored client id. A missing app (GitLab's volume was reset) is created anew;
# an app whose secret no longer matches the stored one (rotated in the GitLab UI) gets a new
# secret, or the hub's token exchange would fail with invalid_client on the next connect.
app = Authn::OauthApplication.find_by(uid: INPUT[:client_id]) unless INPUT[:client_id].empty?
if app
  app.update!(redirect_uri: INPUT[:redirect]) unless app.redirect_uri == INPUT[:redirect]
  if app.secret_matches?(INPUT[:client_secret])
    puts 'existing'
  else
    app.renew_secret
    app.save!
    puts "renewed #{app.plaintext_secret}"
  end
else
  app = Authn::OauthApplication.create!(
    name: 'Open AgentHub (dev)', redirect_uri: INPUT[:redirect],
    scopes: 'api read_user', confidential: true, organization_id: org.id)
  puts "created #{app.uid} #{app.plaintext_secret}"
end
