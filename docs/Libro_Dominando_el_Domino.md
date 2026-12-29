# DOMINÓ ÓPTIMO
### *Cómo leer la mesa, pensar en pareja y ganar más manos usando ciencia de datos y la escuela del Tigre de Carayaca*

> *"El azar reparte las 28 fichas. La técnica decide quién llega primero a 100."*

---

## Prólogo: Por qué casi todo el mundo juega mal al dominó

Siéntate en cualquier mesa de dominó y observa durante diez minutos. Verás casi siempre el mismo patrón: jugadores que salen «por intuición», se apresuran a descargar sus fichas más gordas pensando solo en su propia mano, celebran cuando hacen pasar a un rival sin fijarse en qué le abrieron al otro, y al perder concluyen con una sonrisa resignada: *«No había nada que hacer, levanté mal juego»*.

Ese jugador —al que los grandes maestros llaman **el jugador personalista**— está regalando puntos en prácticamente cada mano.

Para comprobar cuánto pesa realmente la estrategia frente a la suerte, construimos un laboratorio computacional que combina dos mundos:
1. **Un Oráculo Minimax de Información Perfecta**, capaz de calcular el resultado matemático exacto de una mano como si todas las fichas estuvieran boca arriba.
2. **La Escuela Clásica del Dr. Héctor Simosa Alarcón (*El Tigre de Carayaca*)**, codificada como un jugador realista que solo ve sus propias 7 fichas y lo que ocurre públicamente en la mesa.

Luego enfrentamos las estrategias en **40,000 manos en torneo duplicado** (jugando exactamente los mismos repartos de ida y vuelta para neutralizar por completo la suerte). El veredicto de los datos fue aplastante:

* Un jugador que aplica un sistema de lectura y pareja anota un **44% más de puntos totales** que el jugador intuitivo que solo descarga fichas altas (`108,269` puntos frente a `75,228` en 10,000 manos duplicadas).
* Frente al juego sin criterio, anota casi **el triple de puntos** (`159,082` frente a `59,491`).
* Medido jugada por jugada contra la perfección matemática de Minimax, reduce casi a la mitad los puntos regalados por turno (`7.13` pts de error promedio frente a `12.68` del jugador intuitivo y `20.94` del azar).

Este libro traduce esa evidencia científica y décadas de sabiduría de mesa en un **manual claro, práctico y directo**. No necesitas una memoria fotográfica extraordinaria ni fórmulas imposibles: solo necesitas un método ordenado para **diagnosticar tu mano, elegir la salida correcta, leer a tu compañero y tomar la mejor decisión en cada encrucijada**.

---

# CAPÍTULO 1
## La matemática oculta detrás de las 28 fichas

Antes de memorizar una sola jugada, necesitas entender el terreno en el que compites. Un juego de dominó doble-seis parece sencillo porque solo tiene **28 fichas**, pero su universo combinatorio rivaliza con los grandes juegos de estrategia:

| Concepto | Cantidad exacta | Qué significa en la mesa |
| :--- | ---: | :--- |
| **Manos posibles para ti (7 fichas)** | **1,184,040** | Más de un millón de manos iniciales distintas. |
| **Combinaciones de pareja (14 fichas)** | **40,116,600** | Tú y tu compañero forman un solo equipo de 14 piedras. |
| **Formas en que pueden repartirse las 21 fichas ocultas** | **399,072,960** | Casi 400 millones de mesas ocultas posibles frente a tus 7 fichas. |
| **Reparticiones completas entre 4 jugadores** | **472,518,347,558,400** | Más de **472 billones** de manos diferentes. |

### Las tres leyes invariantes que debes tatuarte en la mente

1. **La regla de los 168 puntos:** Todas las fichas del mazo suman exactamente **168 tantos** (promedio exacto de **6 puntos por ficha**). Cada punto que sale a la mesa desaparece del pool oculto. Al restar los puntos en mesa de `168`, sabes al instante cuántos puntos siguen vivos en las manos.
2. **La regla del 7 y el 8:** Existen exactamente **7 fichas** de cada pinta (`0` al `6`), que suman **8 puntas** porque el doble cuenta por dos. Cuando ves 6 fichas de un mismo palo jugadas en mesa, sabes con certeza absoluta que solo queda 1 viva —y si el extremo abierto coincide con ella, esa última ficha **tranca** ese palo.
3. **Se compite a 100 puntos, no a manos ganadas:** Ganar una mano cobrando 6 tantos y perder la siguiente cediendo 38 es un pésimo negocio. A veces la jugada óptima no busca dominar, sino **cortar la hemorragia** y entregar 8 puntos en lugar de 32.

### Lo que demostraron 40,000 manos reales en el laboratorio

| Duelo en torneo duplicado (10,000 manos c/u) | Victoria Equipo A | Derrota | Empate | Ventaja neta / mano | Dominó / Tranca |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Estrategia de Pareja (Tigre) vs. Descarga Intuitiva** | **56.73% ± 0.97%** | 41.76% | 1.51% | **+3.30 pts** | 78.9% / 21.1% |
| **Estrategia de Pareja (Tigre) vs. Azar** | **67.32% ± 0.92%** | 31.07% | 1.61% | **+9.96 pts** | 73.6% / 26.4% |
| **Descarga Intuitiva vs. Azar** | 61.80% ± 0.95% | 36.67% | 1.53% | +6.83 pts | 78.8% / 21.2% |
| **Tigre (con salida libre) vs. Tigre (espejo)** | **62.57% ± 0.95%** | 35.70% | 1.73% | **+7.31 pts** | 74.0% / 26.0% |

> [!IMPORTANT]
> **Dos verdades que cambian tu manera de jugar desde hoy:**
> 1. **Tener la salida libre vale oro:** entre parejas del mismo nivel, quien tiene la salida gana el **62.57%** de las manos (`+7.31 pts/mano`). Desperdiciar tu salida es el error más caro del dominó.
> 2. **Tres de cada cuatro manos acaban en Dominó (74%), pero una de cada cuatro acaba en Tranca (26%).** Quien no sabe calcular trancas regala un cuarto del partido.

---

# CAPÍTULO 2
## Radiografía en 5 segundos: cómo reconocer tu mano y elegir tu plan

En cuanto levantas tus 7 fichas —antes de tocar ninguna— haz siempre esta radiografía rápida en tres pasos:
1. **Cuenta tus dobles** y mira si están **acompañados** (tienes al menos otra ficha de ese número) o **en pelo** (están solos).
2. **Detecta tus fallas** (qué números del `0` al `6` **no** aparecen ni una sola vez en tu mano).
3. **Cuenta tus mayorías y violines:** tienes **mayoría** con **4 fichas** de una misma pinta, y **violín** con **5, 6 o 7**. *(Ojo: 3 fichas mixtas sin el doble NO son mayoría).*

### El mito de los dobles vs. la verdad brutal de las fallas

Muchos jugadores temen levantar dobles y pasan por alto sus fallas. Nuestros datos sobre **10,000 manos reales** confirman con precisión quirúrgica una de las frases más famosas del Tigre de Carayaca (*«en dominó es preferible tener dobles que fallas»*):

| Tu mano inicial (saliendo) | Frecuencia | % Victoria | Promedio neto / mano |
| :--- | :---: | :---: | :---: |
| **0 dobles** | 9.6% | 67.19% | +8.71 pts |
| **1 doble** | 32.8% | **69.38%** | **+10.46 pts** |
| **2 dobles** | 36.1% | 60.94% | +6.88 pts |
| **3 dobles** | 17.4% | 54.48% | +3.37 pts |
| **4 dobles** | 3.6% | 47.24% | -0.31 pts |
| **5 dobles** | 0.4% | 34.88% | -4.19 pts |

Ahora compara eso con las **fallas**:

| Cantidad de fallas en tu mano | Frecuencia | % Victoria | Promedio neto / mano |
| :--- | :---: | :---: | :---: |
| **0 fallas (mano completa)** | 42.5% | **68.45%** | **+10.16 pts** |
| **1 falla** | 46.9% | 59.73% | +6.02 pts |
| **2 fallas** | 10.2% | 52.06% | +1.84 pts |
| **3 fallas** | 0.4% | **37.50%** | **-5.53 pts** |

**¿Qué descubrimos aquí?**
* **1 doble teniendo la salida es incluso mejor que 0 dobles** (`69.38%` vs. `67.19%`), porque al abrir con ese único doble lo colocas gratis en el Turno 1 y te quedas con 6 fichas mixtas fluidas.
* **Cada falla que levantas te cuesta en promedio ~4.2 puntos por mano.** Tener **3 fallas** (`37.5%`, `-5.53 pts`) es mucho más letal que tener **3 dobles** (`54.5%`, `+3.37 pts`) e incluso peor que tener **4 dobles** (`47.2%`). Un doble puede acomodarse en cualquier turno; una falla te persigue toda la mano obligándote a decir *«paso»*.

### Las tres clases de mano y la estrategia exacta que debes adoptar

| Clasificación | Cómo reconocerla | Datos reales (10,000 manos) | Tu misión en la mano |
| :--- | :--- | :---: | :--- |
| **JUEGO BUENO** | 0 dobles y 0–1 falla; o salidor con 1 único doble y 0 fallas; o violín limpio bien apoyado. | **71.32% victoria** (`+11.20 pts`) | **Atacar y violentar la mano.** Toma la iniciativa, marca tu pinta fuerte o lanza salida Mata-Doble, y busca terminar rápido para cobrar el máximo de tantos. |
| **JUEGO REGULAR** | 1 o 2 dobles con 0–2 fallas manejables. *(Es la mitad de todas las manos: 48%).* | **63.00% victoria** (`+7.71 pts`) | **Transformarla en Buena y conectar con tu pareja.** Prioriza deshacerte de tus dobles temprano, y en tu segunda piedra apóyate en la pinta de tu compañero. |
| **JUEGO MALO** | 3 o más dobles, 3 o más fallas, o combinación de 2+ dobles con 2+ fallas. | **52.63% victoria** (`+2.50 pts`) | **Jugar al sacrificio y al descarte.** No eres el protagonista: juega **para que gane tu pareja**, descarga primero tus fichas altas sueltas (*no puestas*) y solo busca tranca si los números te respaldan. |

> [!TIP]
> **Observa ese 52.63% del Juego Malo:** incluso cuando levantas una mano objetivamente mala, **todavía ganas más de la mitad de las veces** si no entras en pánico, si juegas para tu compañero y si evitas regalar puntos intentando ganar en solitario. *Dos manos regulares coordinadas aplastan a una mano buena jugando sola.*

---

# CAPÍTULO 3
## El arte de la salida: la jugada que define la mano

En la modalidad de salida libre (donde el salidor elige con cuál de sus 7 fichas abrir), la salida no es solo poner una piedra en la mesa: **es el primer mensaje estratégico que le envías a tu compañero**. Si sales de forma caprichosa, engañas primero a tu propia pareja antes que al enemigo.

Usa este árbol de decisión infalible para elegir tu salida en menos de 5 segundos:

```mermaid
flowchart TD
    S["Miras tus 7 fichas para salir"] --> V{"¿Tienes un VIOLÍN (5, 6 o 7 fichas iguales)?"}

    V -- "NO" --> D{"¿Cuántos DOBLES tienes?"}
    D -- "0 dobles" --> M["SALIDA MATA-DOBLE: ficha mixta alta apoyada por sus dos puntas"]
    D -- "1 o más dobles ACOMPAÑADOS" --> DA["Sal por el DOBLE MAYOR ACOMPAÑADO (nunca por el menor)"]
    D -- "Solo dobles EN PELO" --> DP["Sal por el DOBLE MAYOR en pelo (transforma tu mano en buena)"]

    V -- "SÍ: 7 iguales" --> V7["Sal por el DOBLE del violín (descubre tu mano y gana rápido)"]
    V -- "SÍ: 6 iguales" --> V6{"¿Tienes el doble del violín?"}
    V6 -- "Sí" --> V6A["Sal por la 7ª FICHA AJENA al violín (sin excepciones)"]
    V6 -- "No" --> V6B["Sal por otro doble si existe; si no, ficha mixta apoyada del violín"]

    V -- "SÍ: 5 iguales" --> V5{"¿Tienes OTRO doble ajeno al violín?"}
    V5 -- "Sí" --> V5A["Sal por ese DOBLE AJENO (despeja tu mano desde el Turno 1)"]
    V5 -- "No" --> V5B{"¿Tiene fallas o es pinta grande (3, 4, 5 o 6)?"}
    V5B -- "Sí (con el doble)" --> V5C["Sal por el DOBLE del violín (violenta la mano y evita encierro)"]
    V5B -- "No (pinta chica 0, 1 o 2)" --> V5D["Sal mixto por la ficha más alta del violín con apoyo (o ficha grande apoyada en ambas puntas)"]
```

### Cinco secretos de oro sobre la salida que marcan la diferencia

1. **¿Por qué salir por el doble MAYOR acompañado y no por el que tiene más compañía?**
   Supón que tienes `[5|5]` con un cinco (`[2|5]`) y `[3|3]` con tres treses. La salida correcta es **`[5|5]`**, no `[3|3]`. ¿Por qué? Porque si sales por `[3|3]` y dos turnos después inicias el `5`, tu compañero razonará: *«Si tuviera el `[5|5]`, habría salido por él; como no lo hizo, el `[5|5]` lo tiene el rival»*… y **tu propio compañero te ahorcará el `[5|5]`**.
2. **El truco del violín de 6 con el doble:**
   Supón que levantas 6 cuatros (incluido `[4|4]`) y un `[2|5]`. **Sal siempre por `[2|5]`**. Si te quedas con `[2|5]` en la mano, cuando cuadres a cuatros tendrás que soltar tus 6 fichas pero quedarás colgado con `[2|5]` al final. Al sacarte de encima la ficha extraña en la salida, en cuanto cuadres a cuatros ganas la mano automáticamente.
3. **La Salida Mata-Doble (cuando no llevas dobles):**
   Si tienes 0 dobles, salir con una piedra mixta alta apoyada (por ejemplo `[3|6]` teniendo otro `3` y otro `6`) le dice a tu compañero: **«No tengo ni `[6|6]` ni `[3|3]`»**. Si el rival a tu derecha no se acuesta en uno de esos dobles, tu pareja sabe inmediatamente que el rival a su derecha los esconde, y **debe castigar la otra punta** para cazarlos y ahorcarlos.
4. **Doble pequeño en pelo con mano pesada:**
   Con un único doble en pelo se sale casi siempre por ese doble para limpiar la mano; la única excepción es cuando el doble es diminuto (`[0|0]`, `[1|1]`) y el resto de tu mano son fichas muy altas: ahí puede convenir una salida mata-doble para evitar que los rivales dominen rápido con tus puntos gordos en mano.
5. **Salida por violín grande (`3, 4, 5, 6`) vs. violín pequeño (`0, 1, 2`):**
   Con violín de 5 piezas altas con el doble, sal por el doble para **violentar la mano** (en 2 jugadas ya estás encabezado cobrando muchos puntos y nadie te encierra 3 piezas gordas). Con violín pequeño (`0, 1, 2`) y sin fallas, puedes salir mixto por la ficha más alta del violín con apoyo para cazar un doble grande enemigo mientras desarrollas tus blancos/unos/doses.

---

# CAPÍTULO 4
## El lenguaje silencioso de la mesa: cómo entender qué jugó tu compañero y por qué

Este es el capítulo que separa al aficionado del verdadero maestro. En dominó por parejas **no juegas 7 fichas contra 21; juegas 14 fichas contra 14**. Cada ficha que cae sobre la mesa —y *cómo* cae— es una frase completa en un idioma que debes aprender a leer.

### 1. Qué significa la Primera Piedra de tu compañero (y la tuya)
La primera ficha que juega un jugador que **no** salió tiene únicamente **dos significados válidos**:
* **Anunciar un doble que le incomoda** (prioridad #1), o
* **Iniciar un juego donde tiene mayoría** ($\ge 4$ fichas de esa pinta).

**Regla de lectura instantánea:**
* Si tu compañero **pensó** antes de poner `[4|5]` sobre el `4`, te está diciendo: *«O llevo el `[5|5]` esperando entrada, o tengo mayoría de cincos. ¡Repíteme el 5!»*.
* Si tu compañero **jugó rápido y sin pensar**, te dice: *«Era forzada o de relleno; esta pinta NO me interesa, no la repitas»*.
* **Regla del «Plato de Segunda Mesa»:** Si tu compañero en su 1ª jugada mata un `3` con `[3|2]` y en su 2ª jugada mata otro `3` con `[3|5]`, su juego real es el **`2`**, no el `5`. Si hubiese querido cincos o llevado `[5|5]`, habría puesto `[3|5]` primero. Conclusión: **el `[5|5]` casi seguro está en poder del rival**.

### 2. La Segunda Piedra: «La Llave de la Mano»
El Tigre de Carayaca insiste en que **la segunda piedra que juegas es más decisiva que la propia salida**. Su misión número uno —incluso sacrificando una ficha que te gustaba guardar— es:

> **Reproducir el juego que tu compañero inició pensadamente en su primera piedra.**

¿Por qué es tan poderosa?
1. Si tu compañero llevaba un doble grande, le abres la puerta antes de que los rivales lo ahorquen.
2. Si llevaba mayoría o violín, **combinas tus 7 fichas con las suyas** y aceleran la mano juntos.
3. Si **no** puedes reproducir la pinta de tu pareja en tu segunda jugada, tu compañero acaba de recibir información valiosísima: *«Mi pareja no tiene conexión con mi juego; esas fichas están repartidas entre los rivales»*.

### 3. Lectura por negación y el colapso de las fallas
No necesitas memorizar las 28 fichas de golpe al final de la mano; basta con **ir descartando pintas a medida que suceden los hechos**:
* **Paso explícito:** si un jugador pasa con `2 | 5` en mesa, queda certificado que no tiene ni `2` ni `5`.
* **Negación táctica:** si en mesa hay un `6` abierto hace dos vueltas y el rival no se ha acostado en `[6|6]`, no lo lleva (o lo tiene en una trampa excepcional). Si tu pareja no repite tu salida pudiendo hacerlo, carece de esa pinta.

Mira cómo **cada falla descubierta a un jugador achica matemáticamente su mano oculta**:

| Fallas detectadas a un jugador | Fichas posibles restantes en todo el dominó |
| :--- | :---: |
| 0 fallas conocidas | 28 fichas |
| **Falla en 1 pinta** | **21 fichas** |
| **Falla en 2 pintas** | **15 fichas** |
| **Falla en 3 pintas** | **10 fichas** |
| **Falla en 4 pintas** | **6 fichas** |
| **Falla en 5 pintas** | **3 fichas** |

Cuando a mitad de mano ya salieron 12 fichas a la mesa, tú tienes 4 en la mano y sabes que el rival derecho falló a `6` y `3` (universo de 15 menos las ya jugadas y las tuyas), **literalmente puedes adivinarle casi todas las fichas que le quedan**.

### 4. Cómo descifrar las jugadas de tus rivales
* **El rival a tu derecha (`J1`):** es quien te sigue; intentará tapar tu salida y ponerte pintas donde creas fallar. Si repite con insistencia un palo, evita regalárselo.
* **El rival a tu izquierda (`J3`):** es quien te *arrea* (juega justo antes que tú). Si `J3` inicia una pinta grande (`4, 5, 6`) y tú tienes dos fichas de ella, estás en la posición perfecta para **cuadrarle a muerte (Cuadro Mata-Doble)** para que tu compañero cierre la otra punta.
* **Prohibición absoluta (Norma 6):** *Jamás repitas la pinta que inició un rival*, a menos que estés forzado, que tengas mayoría propia ($\ge 4$) o que necesites acostar su doble grande. Repetir al rival es entregarle la **llave de la mano** en bandeja de plata.

---

# CAPÍTULO 5
## Manual de decisiones tácticas: qué ficha jugar en cada situación y cuándo

Cuando te toca jugar y tienes 2, 3 o 4 opciones legales, aplica esta **jerarquía táctica** (de mayor a menor prioridad) para elegir la ficha ganadora:

### Situación 1: ¿Acostar un doble o esperar?
* **Regla general (Norma 4):** **Acuesta tus dobles temprano.** Dar prioridad a deshacerte de un doble antes que iniciar una corrida mixta transforma un juego regular en bueno y evita morir con 10 o 12 tantos ahorcados.
* **Excepción clave (Cuándo NO cuadrar llevando 4 fichas con el doble):** Si el rival de tu izquierda inicia un palo grande (ej. `5`) y tú tienes 4 cincos **con `[5|5]`**, **NO cuadres a cincos**; acuesta primero el `[5|5]`. Si cuadras, tu pareja interpretará que estás haciendo un *Cuadro Mata-Doble* y te cerrará los cincos a ti mismo. *(Sí puedes cuadrar si el `5` lo inició tu pareja, o si son pintas chicas `0, 1, 2`).*

### Situación 2: «Pegar con Llave» (Tu mejor escudo defensivo)
* **Qué es:** En mesa hay `4 | 5`. Juegas `[0|4]` sobre el `4` dejando `0 | 5`, mientras **retienes en tu mano el `[0|5]`** (la ficha llave que une ambas puntas).
* **Por qué gana manos:** Impide matemáticamente que el siguiente rival cuadre a `5` o a `0` —porque **tú tienes la única ficha capaz de hacer ese cuadro**.
* **Cuándo usarla:** Con frecuencia, especialmente al iniciar **pintas pequeñas (`0, 1, 2, 3`)** o cuando necesitas frenar el ataque del jugador que te sigue.
* **Cuándo evitarla:** En primera ronda si implica iniciar una pinta grande (`5` o `6`) sin apoyo; en ese caso es más seguro castigar la salida del contrario.

### Situación 3: «Pegar con Falla» (*Irse de la falla*)
* **Qué es:** Jugar tu única ficha de un palo, quedando deliberadamente fallo en él.
* **Cuándo usarla:**
  * Cuando necesitas retener una ficha **apoyada** para ahorcar un doble enemigo sin que te la saquen *buchera* (obligada y sin respaldo).
  * Cuando tienes ventaja clara en el marcador (tantera a favor): irse de falla abriendo **pinta grande** presiona al rival. En desventaja, irse abriendo **pinta pequeña** contiene los puntos.
  * Según quién salió: si salió el **rival derecho**, irse de falla abriendo un número **mayor** a la salida; si salió **tu pareja o el rival izquierdo**, abriendo un número **menor**.
* **Cuándo NO usarla:** Nunca «por costumbre» si al hacerlo sacrificas reproducir el palo de tu pareja o acostar un doble incómodo.

### Situación 4: «Fichas Puestas» vs. «Fichas No Puestas»
* **Fichas puestas:** cartas que pertenecen a una serie larga tuya o combinada con tu pareja (por ejemplo, 5 o 6 unos entre ambos). Esas fichas **entrarán solas tarde o temprano**.
* **Fichas no puestas:** dobles laterales, cartas aisladas o fichas ajenas a tu violín.
* **Decisión óptima:** **Juega primero tus fichas no puestas**, sobre todo si además tapan al rival o repiten el juego de tu pareja. El error clásico del jugador impaciente es acelerar su violín dejando un doble lateral atravesado que luego le impide dominar.

### Situación 5: Cuándo hacer guerra a un doble y el «Cuadro Mata-Doble»
* **Las dos condiciones obligatorias para ahorcar un doble:**
  1. **Saber con certeza quién lo tiene**, y
  2. **Tener seguridad real de que se va a ahorcar.**
  Si falta cualquiera de las dos, **dale salida**: perseguir un doble a ciegas suele terminar ahorcando a tu propio compañero o regalando la dominada.
* **Cómo ejecutar el Cuadro Mata-Doble ("cuadro a muerte"):**
  El rival de tu izquierda inicia una pinta alta (ej. `5`) cuyo doble falta por salir y tú no lo tienes. Si posees la piedra del cuadro **más otra ficha de `5` apoyada** (es decir, tienes también cartas de la otra punta de ese segundo `5`), cuadras a `5` en el **Cuadro Nº 1** (nunca en el Nº 2). El rival derecho mata una punta, tu compañero entiende la señal y cierra la otra, y tú conservas el `5` apoyado para ejecutar el golpe final sin que te lo saquen forzado.
* **Regla con 3 fichas iguales sin el doble:** Si el rival abre un palo alto (`3..6`) y tienes 3 mixtas, castiga solo la primera vez si cumple un propósito útil; si a la vuelta siguiente sigue sin ubicarse el doble, **déjalo correr** para quedarte tú con la mayoría. En cambio, si el rival abre un palo **pequeño (`0, 1, 2`)** y tienes 3 mixtas, **aprovéchalo como tu propio ataque** (equivale a un violín de 5 piezas porque el doble es pasivo).

### Situación 6: Cómo decidir un Cuadro (y cuándo cuadrar a favor del rival)
Nunca «cuadres por cuadrar». En cada palo solo caben **3 cuadros** (el tercero es la tranca). Antes de cuadrar, pregúntate siempre **qué ficha va a reventar el rival** y a quién beneficia esa reventada:
* **Elegir entre dos juegos propios (Norma 7):** Desarrolla siempre primero el palo cuyo **doble aún falte por salir** (para destrabar el doble tuyo o de tu pareja). Si ya salieron ambos dobles o ninguno, prefiere el **juego de pinta más grande**.
* **Ambas puntas son del rival, pero distintas, y tienes la piedra del cuadro (Norma 9):** Cuadra hacia la pinta donde **ya salió el doble**. Si ya salieron ambos o ninguno, cuadra hacia la **pinta menor** y priorizando dar entrada al rival que **más fichas tenga en la mano** (para frenar al que está a punto de dominar).
* **Cuadrar a favor del rival:** Cuando ves que tus propias reventadas le abrirían la puerta al enemigo —o que las reventadas del rival le darán a tu compañero la entrada exacta para una tranca ganadora—, **cuadrar al palo enemigo es una jugada magistral**.

### Situación 7: Responder cuando el rival cuadra a su propio juego (Norma 10)
Si el rival cuadra a su palo (ej. `5 | 5`), falta el `[5|5]` por salir, y tú tienes dos cincos (ej. `[5|3]` y `[5|6]`):
* **Castiga rápido** con la ficha que **inicie otro doble que falte por jugar y que tú NO tengas** (preferiblemente mayor al del rival, como `[5|6]`).
* **Qué consigues:** Si el rival siguiente tiene ambos dobles, lo pones en un dilema letal y localizas dónde están los dobles sin gastar tu propio palo de ataque.

### Situación 8: Garantía del doble
* **A tu favor:** Si tienes un doble (ej. `[6|6]`) y además las dos últimas fichas de seis que faltan, tu doble está **garantizado**. No te apresures a acostarlo si tienes un contraataque mejor: llevas ventaja de **tiempo** (necesitas 1 jugada para entrar; el rival necesitaría 2 para quitártelo) y de **tantos**.
* **En tu contra:** Si tú eres quien tiene las dos últimas fichas que garantizan un doble enemigo, **dales salida temprano**. Empeñarte en aguantarlas para intentar contárselo suele terminar con el rival dominándote la mano.

---

# CAPÍTULO 6
## La ciencia exacta de La Tranca: nunca más pierdas un cierre

Una de cada cuatro manos (`26%` en nuestro benchmark) termina trancada. Mientras la mayoría tranca «a ojo» o por refranes falsos (*«tranca por blancos no se pierde»*, *«dominó seguro no se tranca»*), el jugador óptimo calcula la tranca con **aritmética exacta en 10 segundos**.

### El método de la Cifra-Base (4 pasos infalibles)

1. **Suma los puntos jugados en mesa** (incluyendo las fichas con las que vas a cerrar).
2. **Calcula la Cifra-Base (\(C_b\)):** los puntos totales que quedarán fuera de la mesa.
   $$C_b = 168 - \text{Puntos en mesa al cerrar}$$
3. **Divide entre 2 para hallar la línea de victoria:** \(M = \frac{C_b}{2}\).
4. **Calcula tu peor escenario realista en pareja:** suma **tus propios tantos** en mano más los **tantos máximos probables que podría tener tu compañero** (respetando sus fallas conocidas: si pasó por cincos y seises, no le atribuyas fichas de 5 ni de 6).

### Regla de oro para tirar o rechazar la tranca

* **Si \(P_{\text{tuyos}} + P_{\text{compañero, máx}} \le \frac{C_b}{2}\):** **¡TRANCA SEGURA! Tírala siempre**, incluso si tenías dominada por el otro lado (la única excepción es si con la dominada ya llegas a 100 puntos y cierras el partido, mientras la tranca podría empatar).
* **Si \(P_{\text{tuyos}} + P_{\text{compañero, máx}} > \frac{C_b}{2}\):** **Tranca insegura; deséchala** y sigue jugando. Solo se justifica una *"tranca comercial"* arriesgada cuando el adversario está a punto de ganar el partido a 100 y no queda otra salvación.

#### Ejemplo rápido en la mesa
* Hay `112` puntos jugados en mesa (contando tu ficha de cierre).
* **Cifra-Base:** $C_b = 168 - 112 = 56$ puntos encerrados.
* **Línea de victoria:** $M = 56 / 2 = 28$ puntos.
* Tú te quedas con `[1|2]` y `[0|3]` = **`6` puntos**.
* A tu pareja le quedan 2 fichas, y sabes que falló a `6` y a `5`. Lo más pesado que podría llevar son dos fichas con `4` (máximo ~`15` puntos).
* **Total pesimista de tu pareja:** $6 + 15 = 21 \le 28$. **Tranca 100% ganada: ciérrala sin dudar.**

---

# CAPÍTULO 7
## Los 7 errores graves que cuestan el partido (y cómo eliminarlos)

En las pruebas contra nuestro motor Minimax, la gran mayoría de los `ERROR_GRAVE` ($\Delta > 15$ puntos perdidos en un solo turno) provienen siempre de los mismos 7 hábitos:

1. **Repetir la pinta iniciada por el rival (violar la Norma 6):** le regalas el control del ritmo y destrabas su corrida.
2. **Ignorar la primera piedra pensada de tu pareja (violar la Norma 5):** el vicio del «jugador personalista» que juega 7 contra 21.
3. **Salir mal con varios dobles acompañados (Caso 4):** salir por un doble menor acompañado y luego abrir el palo de tu doble mayor provoca que tu propio compañero te lo ahorque.
4. **Acelerar un violín guardando fichas no puestas:** dejas un doble lateral o una carta huérfana sin entrada que te impide cerrar el final.
5. **Hacer guerra a un doble sin saber dónde está:** terminas ahorcando el doble de tu compañero mientras el rival domina libre.
6. **Cuadrar por impulso sin ver las reventadas:** muchas veces un cuadro «bonito» obliga a tu compañero a reventar su propia cabeza y le sirve la mano al enemigo.
7. **Trancar por corazonada o por refranes:** trancar sin calcular la Cifra-Base convierte manos ganadas en pérdidas de 30 o 40 tantos.

---

# CAPÍTULO 8
## Las 10 Reglas de Oro (Chuleta de Bolsillo) y Plan de Entrenamiento

### El Decálogo del Jugador Óptimo

1. **Primera ficha con mensaje:** anúnciale a tu pareja un doble incómodo o una mayoría ($\ge 4$ fichas).
2. **No abras pintas altas sin respaldo:** nunca inicies `3, 4, 5` o `6` sin llevar su doble o mayoría.
3. **Disciplina del ritmo:** piensa al iniciar un juego que te conviene; juega rápido cuando es forzado o irrelevante.
4. **Dobles primero:** da prioridad a anunciar y acostar dobles antes que desarrollar corridas mixtas.
5. **Lealtad a tu compañero:** reproduce la pinta iniciada pensadamente por tu pareja, incluso con sacrificio.
6. **Bloqueo al contrario:** nunca repitas el juego del rival salvo obligación, mayoría propia o doble grande.
7. **Entre dos juegos propios:** prefiere primero aquel cuyo **doble falte por salir**; a igualdad, el de **pinta mayor**.
8. **Cuadro Mata-Doble solo en pintas grandes:** jamás hagas cuadro mata-doble sobre `0, 1` o `2` sin llevar al menos 2 fichas más de ese palo.
9. **Cuadro forzado entre dos puntas rivales distintas:** cuadra donde **ya salió el doble**; a igualdad, a la **pinta menor** y hacia el rival con más fichas.
10. **Contra cuadro enemigo con doble vivo:** castiga rápido iniciando otro doble vivo que tú no tengas, sin gastar tu propio ataque.

---

### Cómo entrenar con tu Laboratorio (`Domino Analyzer`) para subir al siguiente nivel

Con las herramientas ya construidas en tu proyecto puedes entrenarte como un jugador profesional de ajedrez:

1. **Fase 1 — Domina la salida y la lectura de mano (`python juego.py`):**
   * Al iniciar cada mano, revisa el diagnóstico **`BUENO / REGULAR / MALO`**, tus dobles y tus fallas en la tarjeta inferior izquierda.
   * Antes de mirar la pista, decide tú con qué ficha saldrías según el árbol del Capítulo 3. Luego abre **`Análisis [A]`** y compara tu decisión contra la tabla de las **7 Salidas (Minimax vs. Tigre)** y los porcentajes de victoria.
2. **Fase 2 — Entrena con los 3 robots en `IA: TIGRE [M]`:**
   * Activa el modo **`Tigre`** en `J1`, `J2` y `J3` y lee en tiempo real el **Explicador Táctico** de cada turno. Aprenderás a reconocer al instante cuándo *pegas con llave*, cuándo *pegas con falla* y cuándo incumples la *Norma 5* o la *Norma 6*.
3. **Fase 3 — Estudia las 5 manos históricas y crea tus propios problemas (`Laboratorio [L]`):**
   * Carga las 5 partidas reales de torneo del libro (empezando por la **Norma 7: 83 vs. 44 tantos**) con las fichas visibles para ver con claridad cómo un solo cuadro cambia 39 puntos del resultado.
   * Usa **`Vaciar a Bandeja`** y arrastra manualmente las 28 fichas para recrear manos reales que hayas jugado con amigos y descubrir qué habría hecho Minimax y qué habría hecho El Tigre.
4. **Fase 4 — Mide tu progreso con datos reales (MySQL + Benchmark):**
   * Tu meta de entrenamiento es simple y medible:
     * **Nivel Aficionado:** ~40% de precisión óptima | `Delta` ~12–13 pts/turno.
     * **Nivel Competitivo (Escuela Tigre):** **> 60% de precisión óptima** | **`Delta` < 7 pts/turno**.
     * **Nivel Maestro:** **> 70% de precisión óptima** | **`Delta` < 4 pts/turno** y cero `ERROR_GRAVE` en la salida y segunda piedra.

> **Último consejo antes de repartir:**
> *No midas tu progreso por si ganaste la última mano, sino por si bajaste tu Delta promedio. En el corto plazo manda la suerte; después de 100 manos, la ciencia siempre cobra la factura.*
