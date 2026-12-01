// Generado desde ColdChainTracker.sol — no editar a mano.
window.COLDCHAIN_SOLIDITY = String.raw`// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title  ColdChainTracker
/// @notice Trazabilidad térmica on-chain de un lote de vacunas (regla 2 °C – 8 °C).
///
/// Arquitectura híbrida:
///  - ON-CHAIN  : actores, estado del lote y la huella SHA-256 de cada lectura firmada.
///  - OFF-CHAIN : telemetría completa, gráficas, alertas y reportes (ahorro de gas).
///
/// Las temperaturas viajan en centésimas de grado (int16) para evitar punto flotante.
contract ColdChainTracker {

    enum State { Created, InTransit, InQuarantine, Delivered }

    struct Reading {
        int16   tempCenti;   // temperatura en centésimas de °C (480 = 4.80 °C)
        uint64  timestamp;   // unix timestamp en segundos
        bytes32 signature;   // SHA-256 del payload firmado off-chain
    }

    // ─────────────────────────── Actores (inmutables) ───────────────────────────
    address public immutable lab;
    address public immutable carrier;
    address public immutable hospital;

    // ─────────────────────────── Estado del lote ───────────────────────────
    string public batchId;
    State  public state;

    int16 public constant MIN_TEMP_CENTI = 200; //  2.00 °C
    int16 public constant MAX_TEMP_CENTI = 800; //  8.00 °C

    Reading public lastReading;
    uint32  public readingCount;

    // ─────────────────────────── Eventos ───────────────────────────
    event BatchCreated(string batchId, address indexed lab, address carrier, address hospital);
    event TemperatureRecorded(int16 tempCenti, uint64 timestamp, bytes32 signature);
    event QuarantineTriggered(int16 tempCenti, uint64 timestamp, string reason);
    event BatchDelivered(address indexed hospital, uint64 timestamp);

    constructor(address lab_, address carrier_, address hospital_) {
        require(lab_ != address(0) && carrier_ != address(0) && hospital_ != address(0), "Actores invalidos");
        lab      = lab_;
        carrier  = carrier_;
        hospital = hospital_;
    }

    // ─────────────────────────── Paso 1: Creación ───────────────────────────
    function createBatch(string calldata batchId_) external {
        require(msg.sender == lab, "Solo el LABORATORIO puede crear el lote");
        require(bytes(batchId_).length > 0, "El ID del lote no puede estar vacio");
        require(bytes(batchId).length == 0, "El lote ya fue creado");

        batchId = batchId_;
        emit BatchCreated(batchId_, msg.sender, carrier, hospital);
    }

    // ──────────────────────── Pasos 2 y 3: Sensores y validación ────────────────────────
    function recordTemperature(int16 tempCenti_, uint64 timestamp_, bytes32 signature_) external {
        require(msg.sender == carrier, "Solo el TRANSPORTISTA puede registrar lecturas");
        require(bytes(batchId).length > 0, "El lote no ha sido creado");
        require(state == State.Created || state == State.InTransit, "El lote no admite lecturas en este estado");

        if (state == State.Created) {
            state = State.InTransit;
        }

        lastReading = Reading(tempCenti_, timestamp_, signature_);
        readingCount += 1;

        emit TemperatureRecorded(tempCenti_, timestamp_, signature_);

        if (tempCenti_ < MIN_TEMP_CENTI || tempCenti_ > MAX_TEMP_CENTI) {
            state = State.InQuarantine;
            emit QuarantineTriggered(tempCenti_, timestamp_, "Ruptura de cadena de frio: fuera de 2-8 C");
        }
    }

    // ─────────────────────────── Paso 4: Entrega ───────────────────────────
    function confirmDelivery() external {
        require(msg.sender == hospital, "Solo el HOSPITAL puede confirmar la entrega");
        require(bytes(batchId).length > 0, "El lote no ha sido creado");
        require(state != State.Delivered, "El lote ya fue entregado");
        require(state != State.InQuarantine, "Lote en CUARENTENA: entrega bloqueada");
        require(state == State.InTransit, "El lote aun no inicia transito");

        state = State.Delivered;
        emit BatchDelivered(msg.sender, uint64(block.timestamp));
    }

    // ─────────────────────────── Utilidad de lectura ───────────────────────────
    function isTempSafe(int16 tempCenti_) external pure returns (bool) {
        return tempCenti_ >= MIN_TEMP_CENTI && tempCenti_ <= MAX_TEMP_CENTI;
    }
}
`;
