"""Los secretos de prueba se arman al correr: ninguno queda escrito con la forma de uno real.

Un texto `whsec_…` literal en el repositorio dispara los detectores de secretos, aunque sea
inventado. Estas funciones dan el mismo valor sin dejarlo escrito.
"""

import base64

#: El texto del que sale el secreto que usan los vectores de conformidad.
TEXTO_DE_LOS_VECTORES = "omniwebhook-secreto-sintetico-01"


def secreto_estandar(texto: str = TEXTO_DE_LOS_VECTORES) -> str:
    """Un secreto sintético con la forma de Standard Webhooks: `whsec_` más `texto` en base64."""
    return "whsec_" + base64.b64encode(texto.encode()).decode()
