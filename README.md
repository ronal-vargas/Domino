# Dominó Óptimo — Laboratorio de Estrategia e IA

Aplicación gráfica interactiva y laboratorio computacional para el estudio del **dominó doble-6 en parejas (4 jugadores × 7 fichas)**. Combina un **Oráculo Minimax de información perfecta**, la codificación estratégica de la **Escuela del Tigre de Carayaca** y herramientas de simulación estadística masiva.

## Nota del autor

> Me apasiona el dominó y lo he jugado durante años. Creé este programa con el propósito de entender y perfeccionar técnicas de juego, así como analizar matemáticamente distintas estrategias para poner a prueba y romper mitos tradicionales de la mesa.
>
> Publico todo el código de forma abierta como un aporte al estudio y crecimiento de este gran juego.
>
> — **Ronal Vargas**

## 🎮 Jugar en línea (Web — PC y Móvil)

Puedes jugar directamente desde el navegador en escritorio, tablet o celular (sin instalar nada):

👉 **[https://ronal-vargas.github.io/Domino/](https://ronal-vargas.github.io/Domino/)**

## Características principales

- **Versión Web Responsiva y Multijugador Online (`web/`)**:
  - **Modo Solo y Multijugador Online P2P (WebRTC)**: crea mesas públicas o comparte enlace directo (`?mesa=SALA-1`), elige puesto disponible (**Compañero/Pareja**, **Derecha** o **Izquierda**), aprobación de invitados en tiempo real por el anfitrión, robots IA cubriendo los asientos libres y **Chat en vivo**.
  - **Reglas oficiales de partido a 100 puntos**: sorteo inicial de la salida entre los 4 jugadores y rotación automática de la salida al jugador de la derecha en cada mano siguiente.
  - **Diseño adaptable PC y móvil**: animaciones, *Drag & Drop* táctil, sonido procedural Web Audio, Oráculo Minimax en *Web Worker*, IA del Tigre de Carayaca, Laboratorio de 28 fichas y perfil con estadísticas locales.
- **Interfaz gráfica de escritorio en Pygame (`juego.py`)**: tablero interactivo con temas claro y oscuro, pistas en tiempo real, evaluación jugada por jugada y laboratorio de manos personalizadas.
- **Motor estratégico (`core/`)**:
  - **Solver Minimax con poda Alfa-Beta** y tabla de transposición (`core/solver.py`).
  - **IA Escuela del Tigre de Carayaca** (`core/tigre.py`) con diagnóstico de manos individuales y en pareja, lectura de mesa y decisiones con información imperfecta.
  - **Análisis probabilístico** (`core/analisis_estrategico.py`) comparando desempeño Minimax vs. Tigre.
- **Benchmark estadístico (`scripts/benchmark_estrategias.py`)**: torneos duplicados en paralelo para evaluar estrategias con intervalos de confianza y exportación a CSV.
- **Persistencia opcional (`storage/`)**: caché local ultrarrápida en **LMDB** y registro histórico de partidas y precisión en **MySQL/MariaDB**.
- **Documentación (`docs/`)**: manual completo de estrategia y ciencia de datos del dominó.

## Estructura del proyecto

```text
.
├── juego.py                        # Punto de entrada principal (interfaz gráfica Pygame)
├── requirements.txt                # Dependencias de Python
├── core/                           # Motor de reglas, solver Minimax, IA Tigre y análisis
│   ├── analisis_estrategico.py
│   ├── game.py
│   ├── rules.py
│   ├── solver.py
│   ├── tigre.py
│   └── tiles.py
├── ui/                             # Componentes de interfaz y laboratorio de manos
│   └── laboratorio.py
├── storage/                        # Capa opcional de persistencia (LMDB y MySQL)
│   ├── binary_codec.py
│   ├── lmdb_store.py
│   ├── mysql_repo.py
│   └── schema.sql
├── scripts/                        # Scripts de benchmarking y servidor web local
│   ├── benchmark_estrategias.py
│   └── serve_web.py
├── web/                            # Aplicación Web responsiva (HTML5 + CSS + ES Modules + Web Worker)
│   ├── index.html
│   ├── css/
│   └── js/
├── assets/                         # Recursos gráficos (tablero y fichas tema claro/oscuro)
│   ├── tablero.png
│   └── tiles/
│       ├── light/
│       └── dark/
├── data/                           # Resultados de benchmarks
│   └── resultados_benchmark.csv
└── docs/                           # Manual y documentación estratégica
    ├── Libro_Dominando_el_Domino.md
    └── Domino_Optimo_Manual.pdf
```

## Instalación

Requiere **Python 3.10+**.

```bash
git clone https://github.com/ronal-vargas/Domino.git
cd Domino

python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux / macOS:
source .venv/bin/activate

pip install -r requirements.txt
```

## Uso

### 1. Ejecutar el juego (GUI)

```bash
python juego.py
```

Opciones útiles:

```bash
# Ejecutar solo en memoria (sin LMDB ni MySQL)
python juego.py --sin-bd

# Elegir modo de IA inicial ('tigre' o 'optima') y semilla reproducible
python juego.py --ia tigre --semilla 42 --jugador "TuNombre"
```

### 2. Ejecutar la versión Web localmente

```bash
python scripts/serve_web.py --port 8080
```

Luego abre `http://localhost:8080/` en tu navegador (o la dirección IP local mostrada en consola desde tu celular en la misma red Wi-Fi).

### 3. Ejecutar el benchmark de estrategias

```bash
python scripts/benchmark_estrategias.py --repartos 1000 --workers 4
```

Por defecto, los resultados se exportan a `data/resultados_benchmark.csv`.

### 4. Persistencia opcional (MySQL)

Si deseas registrar partidas y métricas en MySQL/MariaDB, asegúrate de tener el servicio activo; el esquema definido en `storage/schema.sql` se inicializa automáticamente al iniciar `juego.py` (sin `--sin-bd`). Si MySQL no está disponible, el juego continúa funcionando con caché local LMDB o en memoria.
