import { useCallback } from 'react'
import { Link, useParams } from 'react-router'
import { EmptyState } from '../components/EmptyState'
import { Screen } from '../components/Screen'
import { useAuth } from '../lib/auth'
import type { DataBackend, Profile } from '../lib/data'
import { useData, useLoad } from '../lib/data-context'
import { Avatar, Loading, NoData, Retry } from './ProfilePages'

type Side = 'followers' | 'following'

function titleFor(side: Side, profile: Profile, isMe: boolean) {
  if (side === 'followers') {
    return isMe ? 'People who follow you' : `People who follow ${profile.username}`
  }
  return isMe ? 'People you follow' : `People ${profile.username} follows`
}

function emptyText(side: Side, profile: Profile, isMe: boolean) {
  if (side === 'followers') {
    return isMe ? 'No one follows you yet.' : `No one follows ${profile.username} yet.`
  }
  return isMe ? 'You don’t follow anyone yet.' : `${profile.username} doesn’t follow anyone yet.`
}

export function PersonRow({ person, data }: { person: Profile; data: DataBackend }) {
  return (
    <li>
      <Link className="person-row" to={`/u/${person.username}`}>
        <Avatar profile={person} data={data} size={44} />
        <span className="person-text">
          <span className="person-name">{person.username}</span>
        </span>
      </Link>
    </li>
  )
}

function FollowListPage({ side }: { side: Side }) {
  const { username = '' } = useParams()
  const data = useData()
  const { user } = useAuth()
  const load = useCallback(async () => {
    if (!data) return null
    const profile = await data.profileByUsername(username)
    if (!profile) return null
    const people =
      side === 'followers' ? await data.followersOf(profile.id) : await data.followingOf(profile.id)
    return { profile, people }
  }, [data, username, side])
  const loaded = useLoad(data ? load : null)
  const fallbackTitle = side === 'followers' ? 'Followers' : 'Following'

  if (!data) {
    return (
      <Screen title={fallbackTitle}>
        <NoData />
      </Screen>
    )
  }
  if (loaded.status === 'loading') return <Loading />
  if (loaded.status === 'error') {
    return (
      <Screen title={fallbackTitle}>
        <Retry message="Couldn’t load this list." retry={loaded.retry} />
      </Screen>
    )
  }
  if (!loaded.value) {
    return (
      <Screen title="Profile not found">
        <EmptyState doodle="sparkles">
          <p className="muted">
            No one here goes by {username}. <Link to="/">Go to your feed</Link>
          </p>
        </EmptyState>
      </Screen>
    )
  }

  const { profile, people } = loaded.value
  const isMe = profile.id === user?.id
  return (
    <Screen title={titleFor(side, profile, isMe)}>
      <p className="back-link">
        <Link to={isMe ? '/profile' : `/u/${profile.username}`}>
          {isMe ? 'Back to your profile' : `Back to ${profile.username}’s profile`}
        </Link>
      </p>
      {people.length === 0 ? (
        <EmptyState doodle="sparkles">
          <p className="muted empty">{emptyText(side, profile, isMe)}</p>
        </EmptyState>
      ) : (
        <ul className="people-list">
          {people.map((person) => (
            <PersonRow key={person.id} person={person} data={data} />
          ))}
        </ul>
      )}
    </Screen>
  )
}

export function FollowersPage() {
  return <FollowListPage side="followers" />
}

export function FollowingPage() {
  return <FollowListPage side="following" />
}
