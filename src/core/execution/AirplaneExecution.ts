import { renderTroops } from "../../client/Utils";
import {
  Execution,
  Game,
  MessageType,
  Player,
  PlayerType,
  TerraNullius,
  Unit,
  UnitType,
} from "../game/Game";
import { TileRef } from "../game/GameMap";
import { MotionPlanRecord } from "../game/MotionPlans";
import { AttackExecution } from "./AttackExecution";

const malusForRetreat = 25;

export class AirplaneExecution implements Execution {
  private active = true;
  private ticksPerMove = 1;
  private lastMove: number;
  private mg: Game;
  private target: Player | TerraNullius;
  private airplane: Unit;
  private dst: TileRef | null = null;
  private src: TileRef | null = null;
  private motionPlanId = 1;
  private motionPlanDst: TileRef | null = null;
  private path: TileRef[] = [];
  private pathIndex = 0;
  private originalOwner: Player;

  constructor(
    private attacker: Player,
    private ref: TileRef,
    private troops: number,
  ) {
    this.originalOwner = attacker;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }

  init(mg: Game, ticks: number): void {
    if (!mg.isValidRef(this.ref)) {
      console.warn(`AirplaneExecution: ref ${this.ref} not valid`);
      this.active = false;
      return;
    }

    this.lastMove = ticks;
    this.mg = mg;
    this.target = mg.owner(this.ref);

    if (
      this.attacker.unitCount(UnitType.Airplane) >=
      mg.config().airplaneMaxNumber()
    ) {
      mg.displayMessage(
        "events_display.no_airplanes_available",
        MessageType.ATTACK_FAILED,
        this.attacker.id(),
        undefined,
        { max: mg.config().airplaneMaxNumber() },
      );
      this.active = false;
      return;
    }

    if (this.target.isPlayer()) {
      const targetPlayer = this.target as Player;
      if (
        targetPlayer.type() !== PlayerType.Bot &&
        this.attacker.type() !== PlayerType.Bot
      ) {
        this.rejectIncomingAllianceRequests(targetPlayer);
      }
    }

    if (this.target.isPlayer() && !this.attacker.canAttackPlayer(this.target)) {
      this.active = false;
      return;
    }

    this.troops ??= mg.config().airplaneAttackAmount(this.attacker);
    this.troops = Math.min(this.troops, this.attacker.troops());

    // Find source airport
    const airports = this.attacker
      .units(UnitType.Airport)
      .filter((u) => !u.isUnderConstruction());
    if (airports.length === 0) {
      console.warn(`${this.attacker} has no airport to launch airplane`);
      this.active = false;
      return;
    }

    this.src = airports[0].tile();
    this.dst = this.ref;

    this.airplane = this.attacker.buildUnit(UnitType.Airplane, this.src, {
      troops: this.troops,
      targetTile: this.dst,
    });

    // Compute straight-line path from src to dst
    this.path = this.computeStraightPath(this.src, this.dst);
    this.pathIndex = 0;

    const motionPlan: MotionPlanRecord = {
      kind: "grid",
      unitId: this.airplane.id(),
      planId: this.motionPlanId,
      startTick: ticks + this.ticksPerMove,
      ticksPerStep: this.ticksPerMove,
      path: this.path,
    };
    this.mg.recordMotionPlan(motionPlan);
    this.motionPlanDst = this.dst;

    if (this.target.id() !== mg.terraNullius().id()) {
      mg.displayIncomingUnit(
        this.airplane.id(),
        `Air invasion incoming from ${this.attacker.displayName()} (${renderTroops(this.airplane.troops())})`,
        MessageType.NAVAL_INVASION_INBOUND,
        this.target.id(),
      );
    }

    this.mg.stats().boatSendTroops(this.attacker, this.target, this.airplane.troops());
  }

  tick(ticks: number): void {
    if (this.dst === null) {
      this.active = false;
      return;
    }
    if (!this.active) {
      return;
    }
    if (!this.airplane.isActive()) {
      this.active = false;
      return;
    }
    if (ticks - this.lastMove < this.ticksPerMove) {
      return;
    }
    this.lastMove = ticks;

    // Ownership transfer on teammate disconnect
    const planeOwner = this.airplane.owner();
    if (
      this.originalOwner.isDisconnected() &&
      planeOwner !== this.originalOwner &&
      planeOwner.isOnSameTeam(this.originalOwner)
    ) {
      this.attacker = planeOwner;
      this.originalOwner = planeOwner;
    }

    // Handle retreat
    if (this.airplane.airplaneState().isRetreating) {
      this.handleRetreat(ticks);
      return;
    }

    // Move along the pre-computed path
    this.pathIndex++;
    if (this.pathIndex >= this.path.length) {
      // Arrived at destination
      this.handleArrival();
      return;
    }

    const nextTile = this.path[this.pathIndex];
    this.airplane.move(nextTile);

    if (this.dst !== this.motionPlanDst) {
      this.motionPlanId++;
      this.mg.recordMotionPlan({
        kind: "grid",
        unitId: this.airplane.id(),
        planId: this.motionPlanId,
        startTick: ticks + this.ticksPerMove,
        ticksPerStep: this.ticksPerMove,
        path: this.path.slice(this.pathIndex),
      });
      this.motionPlanDst = this.dst;
    }
  }

  private handleArrival(): void {
    if (this.mg.owner(this.dst!) === this.attacker) {
      // Retreated back to own territory
      const deaths = this.airplane.troops() * (malusForRetreat / 100);
      const survivors = this.airplane.troops() - deaths;
      this.attacker.addTroops(survivors);
      this.airplane.delete(false);
      this.active = false;
      this.mg.stats().boatArriveTroops(this.attacker, this.target, survivors);
      if (deaths) {
        this.mg.displayMessage(
          "events_display.attack_cancelled_retreat",
          MessageType.ATTACK_CANCELLED,
          this.attacker.id(),
          undefined,
          { troops: renderTroops(deaths) },
        );
      }
      return;
    }

    this.attacker.conquer(this.dst!);
    if (this.target.isPlayer() && this.attacker.isFriendly(this.target)) {
      this.attacker.addTroops(this.airplane.troops());
    } else {
      this.mg.addExecution(
        new AttackExecution(
          this.airplane.troops(),
          this.attacker,
          this.target.id(),
          this.dst!,
          false,
        ),
      );
    }
    this.airplane.delete(false);
    this.active = false;
    this.mg.stats().boatArriveTroops(this.attacker, this.target, this.airplane.troops());
  }

  private handleRetreat(ticks: number): void {
    const airports = this.attacker
      .units(UnitType.Airport)
      .filter((u) => !u.isUnderConstruction());
    if (airports.length === 0) {
      this.attacker.addTroops(this.airplane.troops());
      this.airplane.delete(false);
      this.active = false;
      return;
    }

    const retreatDst = airports[0].tile();
    const retreatPath = this.computeStraightPath(this.airplane.tile(), retreatDst);
    this.path = retreatPath;
    this.pathIndex = 0;
    this.dst = retreatDst;

    this.airplane.updateAirplaneState({ isRetreating: false });

    // Re-compute on next tick by resetting retreat logic
    // Actually just redirect path: continue moving toward airport
    this.motionPlanId++;
    this.mg.recordMotionPlan({
      kind: "grid",
      unitId: this.airplane.id(),
      planId: this.motionPlanId,
      startTick: ticks + this.ticksPerMove,
      ticksPerStep: this.ticksPerMove,
      path: retreatPath,
    });
    this.motionPlanDst = retreatDst;
  }

  /** Compute a straight-line tile path from src to dst using Bresenham's line algorithm. */
  private computeStraightPath(src: TileRef, dst: TileRef): TileRef[] {
    const map = this.mg.map();
    let x0 = map.x(src);
    let y0 = map.y(src);
    const x1 = map.x(dst);
    const y1 = map.y(dst);

    const path: TileRef[] = [];
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;

    while (true) {
      const ref = map.ref(x0, y0);
      if (map.isValidRef(ref)) {
        path.push(ref);
      }
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        y0 += sy;
      }
    }

    return path;
  }

  owner(): Player {
    return this.attacker;
  }

  isActive(): boolean {
    return this.active;
  }

  private rejectIncomingAllianceRequests(target: Player): void {
    const request = this.attacker
      .incomingAllianceRequests()
      .find((ar) => ar.requestor() === target);
    if (request !== undefined) {
      request.reject();
    }
  }
}
