package domain

// PackageVersion es la versión de este paquete. La actualiza el circuito de
// publicación.
const PackageVersion = "0.7.0" // x-release-please-version

// UserAgent es la cabecera user-agent de cada intento de entrega (sección 7).
const UserAgent = "omniwebhook/" + PackageVersion + " (go)"

// SpecVersion es la versión de la especificación que cumple este paquete.
const SpecVersion = "0"
