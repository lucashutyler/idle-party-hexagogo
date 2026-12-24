import type { FriendRequest } from '@idle-party-rpg/shared';
import { renameFields, renameInSet, renameMapKey } from '../UsernameKeyed.js';

/**
 * FriendsSystem manages friend requests and confirmed friendships.
 * Friends require a request/accept flow (two-way relationship).
 * Outgoing requests are persisted per-player; incoming requests are
 * derived from other players' outgoing requests.
 */
export class FriendsSystem {
  /** Confirmed mutual friends per player. */
  private friendLists = new Map<string, Set<string>>();

  /** Outgoing requests: sender → Map<target, FriendRequest>. */
  private outgoingRequests = new Map<string, Map<string, FriendRequest>>();

  /** Incoming requests (derived index): target → Map<sender, FriendRequest>. */
  private incomingRequests = new Map<string, Map<string, FriendRequest>>();

  /** Whose lists are whole. Making friends with someone else starts a list with only that friend in it. */
  private readonly loaded = new Set<string>();

  /** Initialize a player's friend list and outgoing requests (from save data or empty). */
  initPlayer(username: string, friends: string[] = [], outgoing: FriendRequest[] = []): void {
    this.loaded.add(username);
    this.friendLists.set(username, new Set(friends));

    const outMap = new Map<string, FriendRequest>();
    for (const req of outgoing) {
      outMap.set(req.toUsername, req);

      // Rebuild incoming index for the target
      let inMap = this.incomingRequests.get(req.toUsername);
      if (!inMap) {
        inMap = new Map();
        this.incomingRequests.set(req.toUsername, inMap);
      }
      inMap.set(req.fromUsername, req);
    }
    this.outgoingRequests.set(username, outMap);

    // Ensure incoming map exists for this player
    if (!this.incomingRequests.has(username)) {
      this.incomingRequests.set(username, new Map());
    }
  }

  isLoaded(username: string): boolean {
    return this.loaded.has(username);
  }

  /**
   * Send a friend request. Returns 'created' or 'auto_accepted' on success, or an error string.
   * If the target already sent a request to the sender, both are auto-accepted as friends.
   */
  sendRequest(fromUsername: string, toUsername: string): 'created' | 'auto_accepted' | string {
    if (fromUsername === toUsername) return 'Cannot send a friend request to yourself';

    const friends = this.friendLists.get(fromUsername);
    if (friends?.has(toUsername)) return 'Already friends';

    const outMap = this.outgoingRequests.get(fromUsername);
    if (outMap?.has(toUsername)) return 'Friend request already sent';

    // Check if target already sent a request to us — auto-accept
    const targetOutMap = this.outgoingRequests.get(toUsername);
    if (targetOutMap?.has(fromUsername)) {
      // Auto-accept: add both as friends, clear the existing request
      this.addFriendBothWays(fromUsername, toUsername);
      this.removeRequest(toUsername, fromUsername);
      return 'auto_accepted';
    }

    // Create the request
    const request: FriendRequest = {
      fromUsername,
      toUsername,
      timestamp: Date.now(),
    };

    // Add to outgoing
    let senderOut = this.outgoingRequests.get(fromUsername);
    if (!senderOut) {
      senderOut = new Map();
      this.outgoingRequests.set(fromUsername, senderOut);
    }
    senderOut.set(toUsername, request);

    // Add to incoming index
    let targetIn = this.incomingRequests.get(toUsername);
    if (!targetIn) {
      targetIn = new Map();
      this.incomingRequests.set(toUsername, targetIn);
    }
    targetIn.set(fromUsername, request);

    return 'created';
  }

  /** Accept an incoming friend request. */
  acceptRequest(username: string, fromUsername: string): true | string {
    const inMap = this.incomingRequests.get(username);
    if (!inMap?.has(fromUsername)) return 'Friend request not found';

    this.addFriendBothWays(fromUsername, username);
    this.removeRequest(fromUsername, username);
    return true;
  }

  /** Make two players friends without a request, closing any request between them. */
  befriend(a: string, b: string): void {
    this.addFriendBothWays(a, b);
    this.removeRequest(a, b);
    this.removeRequest(b, a);
  }

  /** Decline an incoming friend request. */
  declineRequest(username: string, fromUsername: string): true | string {
    const inMap = this.incomingRequests.get(username);
    if (!inMap?.has(fromUsername)) return 'Friend request not found';

    this.removeRequest(fromUsername, username);
    return true;
  }

  /** Revoke an outgoing friend request (sender cancels). */
  revokeRequest(fromUsername: string, toUsername: string): true | string {
    const outMap = this.outgoingRequests.get(fromUsername);
    if (!outMap?.has(toUsername)) return 'Friend request not found';

    this.removeRequest(fromUsername, toUsername);
    return true;
  }

  /** Remove a confirmed friend from both players' lists. */
  removeFriend(username: string, friendUsername: string): boolean {
    const aFriends = this.friendLists.get(username);
    const bFriends = this.friendLists.get(friendUsername);
    const removed = aFriends?.delete(friendUsername) ?? false;
    bFriends?.delete(username);
    return removed;
  }

  /** Get a player's confirmed friend list. */
  getFriends(username: string): string[] {
    const friends = this.friendLists.get(username);
    return friends ? Array.from(friends) : [];
  }

  /** Get a player's outgoing (sent) friend requests. */
  getOutgoingRequests(username: string): FriendRequest[] {
    const outMap = this.outgoingRequests.get(username);
    return outMap ? Array.from(outMap.values()) : [];
  }

  /** Get a player's incoming (received) friend requests. */
  getIncomingRequests(username: string): FriendRequest[] {
    const inMap = this.incomingRequests.get(username);
    return inMap ? Array.from(inMap.values()) : [];
  }

  /** Check if two players are confirmed mutual friends. */
  areMutualFriends(a: string, b: string): boolean {
    const aFriends = this.friendLists.get(a);
    return aFriends?.has(b) ?? false;
  }

  /** Drops friends whose own list no longer has this player. One who isn't loaded stays. True if any went. */
  dropFormerFriends(username: string): boolean {
    const friends = this.friendLists.get(username);
    const former = [...friends ?? []].filter(f => this.friendLists.get(f)?.has(username) === false);
    for (const f of former) friends?.delete(f);
    return former.length > 0;
  }

  /** Takes this player out of loaded lists of people they no longer have as a friend. Returns whose lists changed. */
  dropFromFormerFriends(username: string): string[] {
    const friends = this.friendLists.get(username);
    const changed: string[] = [];
    for (const [other, list] of this.friendLists) {
      if (other !== username && !friends?.has(other) && list.delete(username)) changed.push(other);
    }
    return changed;
  }

  /** Take a suspended player out of memory. Their friends keep them, so the friendship is there when they return. */
  unloadPlayer(username: string): void {
    this.loaded.delete(username);
    this.friendLists.delete(username);

    // Remove outgoing requests (and their incoming index entries)
    const outMap = this.outgoingRequests.get(username);
    if (outMap) {
      for (const target of outMap.keys()) {
        this.incomingRequests.get(target)?.delete(username);
      }
    }
    this.outgoingRequests.delete(username);

    // Remove incoming requests (and their outgoing entries)
    const inMap = this.incomingRequests.get(username);
    if (inMap) {
      for (const sender of inMap.keys()) {
        this.outgoingRequests.get(sender)?.delete(username);
      }
    }
    this.incomingRequests.delete(username);
  }

  rename(oldUsername: string, newUsername: string): void {
    for (const friends of this.friendLists.values()) renameInSet(friends, oldUsername, newUsername);
    renameMapKey(this.friendLists, oldUsername, newUsername);
    renameInSet(this.loaded, oldUsername, newUsername);
    for (const requests of [this.outgoingRequests, this.incomingRequests]) {
      for (const byOther of requests.values()) {
        for (const request of byOther.values()) renameFields(request, ['fromUsername', 'toUsername'], oldUsername, newUsername);
        renameMapKey(byOther, oldUsername, newUsername);
      }
      renameMapKey(requests, oldUsername, newUsername);
    }
  }

  /** Add both players to each other's friend lists. */
  private addFriendBothWays(a: string, b: string): void {
    let aFriends = this.friendLists.get(a);
    if (!aFriends) {
      aFriends = new Set();
      this.friendLists.set(a, aFriends);
    }
    aFriends.add(b);

    let bFriends = this.friendLists.get(b);
    if (!bFriends) {
      bFriends = new Set();
      this.friendLists.set(b, bFriends);
    }
    bFriends.add(a);
  }

  /** Remove a request from both outgoing and incoming indexes. */
  private removeRequest(fromUsername: string, toUsername: string): void {
    this.outgoingRequests.get(fromUsername)?.delete(toUsername);
    this.incomingRequests.get(toUsername)?.delete(fromUsername);
  }
}
