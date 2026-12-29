CREATE DATABASE IF NOT EXISTS domino_analyzer
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE domino_analyzer;

CREATE TABLE IF NOT EXISTS partidas (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    jugador_nombre VARCHAR(100) NOT NULL,
    semilla_reparticion INT UNSIGNED NULL,
    estado_inicial BINARY(12) NOT NULL,
    estado ENUM('en_curso', 'finalizada') NOT NULL DEFAULT 'en_curso',
    puntaje_final SMALLINT NULL,
    turnos_evaluados TINYINT UNSIGNED NOT NULL DEFAULT 0,
    aciertos_optimos TINYINT UNSIGNED NOT NULL DEFAULT 0,
    precision_simple DECIMAL(5,2) NULL,
    delta_promedio DECIMAL(6,2) NULL,
    creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finalizado_en TIMESTAMP NULL,
    INDEX idx_jugador_fecha (jugador_nombre, creado_en)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS evaluacion_turnos (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    partida_id BIGINT UNSIGNED NOT NULL,
    numero_turno TINYINT UNSIGNED NOT NULL,
    estado_binario BINARY(12) NOT NULL,
    opciones_legales TINYINT UNSIGNED NOT NULL,
    ficha_optima TINYINT UNSIGNED NOT NULL,
    extremo_optimo TINYINT NOT NULL,
    peso_optimo SMALLINT NOT NULL,
    ficha_humana TINYINT UNSIGNED NOT NULL,
    extremo_humano TINYINT NOT NULL,
    peso_humano SMALLINT NOT NULL,
    delta SMALLINT UNSIGNED NOT NULL,
    es_optima BOOLEAN NOT NULL,
    clasificacion ENUM('FORZADA', 'OPTIMA', 'BUENA', 'IMPRECISION', 'ERROR_GRAVE') NOT NULL,
    creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_turnos_partida
        FOREIGN KEY (partida_id) REFERENCES partidas(id)
        ON DELETE CASCADE,
    INDEX idx_partida_turno (partida_id, numero_turno)
) ENGINE=InnoDB;