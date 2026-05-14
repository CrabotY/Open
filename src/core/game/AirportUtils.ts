import { Game, Player, UnitType } from "./Game";
import { TileRef } from "./GameMap";

export function canBuildAirplane(
  game: Game,
  player: Player,
  tile: TileRef,
): TileRef | false {
  if (player.unitCount(UnitType.Airplane) >= game.config().airplaneMaxNumber()) {
    return false;
  }

  const other = game.owner(tile);
  if (other === player) {
    return false;
  }
  if (other.isPlayer() && !player.canAttackPlayer(other)) {
    return false;
  }

  // Player must have at least one airport
  const airports = player.units(UnitType.Airport).filter(
    (u) => !u.isUnderConstruction(),
  );
  if (airports.length === 0) {
    return false;
  }

  // Spawn from the first available airport
  return airports[0].tile();
}

export function findPlayerAirport(player: Player): TileRef | null {
  const airports = player.units(UnitType.Airport).filter(
    (u) => !u.isUnderConstruction(),
  );
  return airports.length > 0 ? airports[0].tile() : null;
}
