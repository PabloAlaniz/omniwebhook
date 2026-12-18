"""El almacén de reservas, el registro de entregas y la bandeja de salida sobre SQLite.

Usan `sqlite3`, de la biblioteca estándar.
"""

from omniwebhook.adapters.ledger.sqlite import (
    DEFAULT_LEDGER_TABLE,
    SqliteDeliveryLedger,
    sqlite_ledger_schema,
    sqlite_ledger_upgrade,
)
from omniwebhook.adapters.outbox.sqlite import (
    DEFAULT_OUTBOX_TABLE,
    Sqlite3ConnectionClient,
    SqliteOutbox,
    sqlite_outbox_schema,
)
from omniwebhook.adapters.stores.sqlite import (
    DEFAULT_TABLE,
    Sqlite3Client,
    SqliteClient,
    SqliteIdempotencyStore,
    sqlite_store_schema,
)

__all__ = [
    "DEFAULT_LEDGER_TABLE",
    "DEFAULT_OUTBOX_TABLE",
    "DEFAULT_TABLE",
    "Sqlite3Client",
    "Sqlite3ConnectionClient",
    "SqliteClient",
    "SqliteDeliveryLedger",
    "SqliteIdempotencyStore",
    "SqliteOutbox",
    "sqlite_ledger_schema",
    "sqlite_ledger_upgrade",
    "sqlite_outbox_schema",
    "sqlite_store_schema",
]
