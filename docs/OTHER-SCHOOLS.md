# Using this at another school

**A private Marketplace listing works only inside the organization that made it.** One school's listing cannot be installed by another domain. There are two ways to use this elsewhere.

## Option 1: deploy your own copy (recommended)

The code is MIT licensed and holds no school's settings.

1. Copy the repository, or download a release.
2. Create your own Cloud project and script projects, and run the [live tests](../addon/LIVE-TESTS.md) with made-up data.
3. Follow [Deployment](DEPLOYMENT.md) to publish a private listing in your own domain.

All your IDs go in `addon/shell/config/*.local.json`, which Git ignores. You should not have to change the code. If you do, keep the license and the [third-party notices](../THIRD-PARTY-NOTICES.md).

Your copy is yours to run: you decide when to update, and nobody at another school can see your files or keys. Keys are not tied to a school, so a key file and its passphrase could be opened by any copy of this code.

Follow your own school's rules on student data. This project makes no claim that using it meets a legal requirement.

## Option 2: a public Marketplace listing

Nobody has decided to do this. It would be a separate project, because **a private listing cannot be made public later**. It would need:

- a separate Cloud project with a **Public** listing and an **External** audience
- **Google's review** of the add-on and listing ([requirements](https://developers.google.com/workspace/marketplace/about-app-review)). Google says it typically takes several days, plus the time for any changes it asks for.
- **OAuth verification.** Google rejects listings that have not completed it. Public apps that use sensitive permissions must submit a video showing how they use them. The Cloud console shows how Google classifies each of the five permissions.
- a public website, privacy policy, terms of service and support contact
- someone responsible for support, updates and security reports from many schools
- a new look at the shared lock and library. **One lock would serve every school**, so saves could wait on strangers, and people outside your domain would need access to the library.
