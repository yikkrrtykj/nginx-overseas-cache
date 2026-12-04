# V2.0.0-rc.4 engineering candidate

- RC4-A makes cold-start DNS recovery retry automatically, preserves deliberate Nginx stops and safely handles pending installer/configuration transactions and management address changes.
- RC4-B adds service and runtime evidence, independent capacity and freshness status, simplified health, advanced diagnostics, and read-only maintenance policy visibility.
- Ubuntu 22.04 uses signed Jammy dependency preparation where the installed Nginx is older than 1.19.3. Ubuntu 24.04 and 26.04 use their supported distro Nginx packages.
- Distribution bundles contain native Go executables and the bundled Web UI. Runtime uses system Nginx and systemd. Go, Python, Node and npm are build or laboratory tooling.
- Event maintenance freezes require an administrator decision. The product does not change automatic APT update configuration.
