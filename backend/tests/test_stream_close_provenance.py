import asyncio
from types import SimpleNamespace

import pytest
from websockets.asyncio.client import ClientConnection,connect
from websockets.asyncio.server import ServerConnection,serve
from websockets.exceptions import ConnectionClosedError

from app import hyperliquid_stream
from test_hyperliquid_stream import consumer,setup


def test_rapid_resume_and_duplicate_suspend_wait_for_current_socket_close(tmp_path):
    async def run():
        app,manager,_,_=await setup(tmp_path)
        clients=[]
        subscriptions=asyncio.Queue()
        pending_echo=asyncio.Queue()

        class Peer(ServerConnection):
            hold_echo=True

            def send_data(self):
                if self.hold_echo and self.protocol.close_rcvd is not None:
                    pending_echo.put_nowait(self)
                    return
                super().send_data()

        async def serve_feed(peer):
            await peer.recv()
            subscriptions.put_nowait(peer)
            await peer.wait_closed()

        def unexpected_backoff():
            pytest.fail('A confirmed GMT close must not enter failure backoff')

        manager.jitter=unexpected_backoff
        try:
            async with serve(serve_feed,'127.0.0.1',0,create_connection=Peer,ping_interval=None) as server:
                uri=f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}'

                async def connector():
                    client=await connect(uri,ping_interval=None)
                    clients.append(client)
                    return client

                manager.connector=connector
                await manager.plan([consumer(feed='trades',interval='')])
                peer=await asyncio.wait_for(subscriptions.get(),5)
                for generation in (1,2):
                    suspension=asyncio.create_task(manager.lifecycle(True))
                    try:
                        assert await asyncio.wait_for(pending_echo.get(),5) is peer
                        assert not suspension.done()
                        await asyncio.wait_for(manager.lifecycle(True),1)
                        await manager.lifecycle(False)
                        assert manager.generation==generation and len(clients)==generation
                    finally:
                        peer.hold_echo=False
                        peer.send_data()
                        await suspension
                    peer=await asyncio.wait_for(subscriptions.get(),5)
                    assert manager.generation==generation+1
                    assert clients[generation-1].close_code==1000
                peer.hold_echo=False
                assert manager.metrics['sent_subscribe']==3
                status=manager.status()
                assert status['connection_count']==status['subscriptions']==status['consumers']==1
                await manager.close()
                assert manager.task.done() and manager.socket is None
        finally:
            await manager.close()
            await app.state.history.close()

    asyncio.run(run())


@pytest.fixture
def hold_failure_backoff(monkeypatch):
    """Observe the calculated failure delay while leaving connection spacing real."""
    delays=asyncio.Queue()
    release=asyncio.Event()
    failure_retry=False

    def jitter():
        nonlocal failure_retry
        failure_retry=True
        return .99

    async def sleep(seconds):
        nonlocal failure_retry
        if failure_retry:
            failure_retry=False
            delays.put_nowait(seconds)
            await release.wait()
        else:
            await asyncio.sleep(seconds)

    class StreamScheduler:
        def __getattr__(self,name):
            return getattr(asyncio,name)

    scheduler=StreamScheduler()
    scheduler.sleep=sleep
    monkeypatch.setattr(hyperliquid_stream,'asyncio',scheduler)
    return jitter,delays,release


@pytest.mark.parametrize('case',[
    'peer_close','peer_close_suspend','tcp_error','tcp_error_delayed','tcp_error_during_local_close',
])
def test_network_close_keeps_failure_backoff(tmp_path,hold_failure_backoff,case):
    async def run():
        app,manager,_,_=await setup(tmp_path)
        jitter,delays,release=hold_failure_backoff
        manager.jitter=jitter
        subscribed=asyncio.Queue()
        peer_can_close=asyncio.Event()
        delayed_error=asyncio.Event()
        clients=[]
        peers=[]
        lifecycle_tasks=[]

        async def suspend_and_resume():
            await manager.lifecycle(True)
            await manager.lifecycle(False)

        class Socket(ClientConnection):
            def connection_lost(self,exc):
                if clients and self is clients[0] and case in ('peer_close_suspend','tcp_error','tcp_error_delayed'):
                    # Queue suspend before connection_lost wakes the reader.
                    lifecycle_tasks.append(asyncio.create_task(suspend_and_resume()))
                super().connection_lost(exc)

            async def recv(self,*args,**kwargs):
                try:
                    return await super().recv(*args,**kwargs)
                except ConnectionClosedError:
                    if self is clients[0] and case=='tcp_error_delayed':
                        delayed_error.set()
                        # The application must recover even if the writer wins
                        # and the reader is cancelled before delivering this error.
                        await asyncio.Future()
                    raise

        class Peer(ServerConnection):
            def send_data(self):
                if (peers and self is peers[0] and case=='tcp_error_during_local_close'
                        and self.protocol.close_rcvd is not None):
                    self.transport.abort()
                    return
                super().send_data()

        async def serve_feed(peer):
            peers.append(peer)
            await peer.recv()
            subscribed.put_nowait(peer)
            if peer is peers[0] and case!='tcp_error_during_local_close':
                await peer_can_close.wait()
                if case.startswith('peer_close'):
                    await peer.close(1001,'server restarting')
                else:
                    peer.transport.abort()
            await peer.wait_closed()

        try:
            async with serve(serve_feed,'127.0.0.1',0,create_connection=Peer,ping_interval=None) as server:
                uri=f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}'

                async def connector():
                    client=await connect(uri,create_connection=Socket,ping_interval=None)
                    clients.append(client)
                    return client

                manager.connector=connector
                await manager.plan([consumer(feed='trades',interval='')])
                try:
                    first=await asyncio.wait_for(subscribed.get(),5)
                    peer_can_close.set()
                    if case=='tcp_error_during_local_close':
                        await suspend_and_resume()
                    assert await asyncio.wait_for(delays.get(),5)==pytest.approx(3.98)
                    await asyncio.gather(*lifecycle_tasks)
                    if case=='tcp_error_delayed':
                        assert delayed_error.is_set()
                    if case.startswith('peer_close'):
                        assert clients[0].protocol.close_rcvd_then_sent is True
                    if case=='tcp_error_during_local_close':
                        assert clients[0].protocol.close_sent is not None
                        assert clients[0].protocol.close_rcvd is None

                    await suspend_and_resume()
                    assert manager.generation==1 and len(clients)==1
                    release.set()
                    second=await asyncio.wait_for(subscribed.get(),5)
                    assert second is not first and manager.generation==2
                    status=manager.status()
                    assert status['connection_count']==status['subscriptions']==status['consumers']==1
                    assert manager.metrics['sent_subscribe']==2
                finally:
                    peer_can_close.set()
                    await manager.close()
                    await asyncio.gather(*lifecycle_tasks)
                assert len(clients)==2
                assert all(client.close_code is not None for client in clients)
                assert manager.task.done() and manager.socket is None
        finally:
            await app.state.history.close()

    asyncio.run(run())


@pytest.mark.parametrize('status,retry_after,expected',[(429,'180',181.98),(401,'1',301.98),(403,'420',421.98)])
def test_handshake_protection_during_suspend(tmp_path,hold_failure_backoff,status,retry_after,expected):
    async def run():
        app,manager,_,_=await setup(tmp_path)
        jitter,delays,release=hold_failure_backoff
        manager.jitter=jitter
        handshake=asyncio.Event()
        reject=asyncio.Event()
        attempts=0

        async def refused():
            nonlocal attempts
            attempts+=1
            handshake.set()
            await reject.wait()
            error=ConnectionError('public access rejected')
            error.response=SimpleNamespace(status_code=status,headers={'Retry-After':retry_after})
            raise error

        manager.connector=refused
        await manager.plan([consumer(feed='trades',interval='')])
        try:
            await asyncio.wait_for(handshake.wait(),5)
            await manager.lifecycle(True)
            reject.set()
            assert await asyncio.wait_for(delays.get(),5)==pytest.approx(expected)
            await manager.lifecycle(False)
            assert manager.state=='limited' and attempts==1 and manager.generation==0
        finally:
            await manager.close()
            await app.state.history.close()

    asyncio.run(run())
