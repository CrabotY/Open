import { Execution, Game, Player, UnitType } from "../game/Game";

export class AirplaneRetreatExecution implements Execution {
  private active = true;

  constructor(
    private player: Player,
    private unitID: number,
  ) {}

  init(_mg: Game, _ticks: number): void {}

  tick(_ticks: number): void {
    const unit = this.player
      .units()
      .find(
        (unit) => unit.id() === this.unitID && unit.type() === UnitType.Airplane,
      );

    if (!unit) {
      console.warn(`Didn't find outgoing airplane with id ${this.unitID}`);
      this.active = false;
      return;
    }

    unit.updateAirplaneState({ isRetreating: true });
    this.active = false;
  }

  owner(): Player {
    return this.player;
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
