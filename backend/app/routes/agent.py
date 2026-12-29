"""IB Agent router — text chat & session endpoints (voice WS bridge plugs in here in Phase 4)."""
from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from backend.app.core.database import get_db
from backend.app.core.rate_limit import rate_limit
from backend.app.models.user import User
from backend.app.schemas.agent import (
    AgentChatRequest,
    AgentChatResponse,
    AgentMessageRead,
    AgentSessionCreate,
    AgentSessionRead,
    AgentToolCallSummary,
)
from backend.app.schemas.common import StandardResponse, ok
from backend.app.services.agent_service import (
    chat_with_agent,
    create_session,
    get_session_for_user,
    list_sessions,
)
from backend.app.services.auth_service import require_roles

router = APIRouter(prefix="/agent", tags=["IB Agent"])


@router.get("/sessions", response_model=StandardResponse[list[AgentSessionRead]])
def get_sessions(db: Session = Depends(get_db), user: User = Depends(require_roles("customer"))):
    return ok([AgentSessionRead.model_validate(s) for s in list_sessions(user, db)])


@router.post("/sessions", response_model=StandardResponse[AgentSessionRead], status_code=status.HTTP_201_CREATED)
def new_session(
    payload: AgentSessionCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("customer")),
):
    session = create_session(user, db, title=payload.title, channel=payload.channel)
    return ok(AgentSessionRead.model_validate(session), "Agent session created.")


@router.get("/sessions/{session_id}/messages", response_model=StandardResponse[list[AgentMessageRead]])
def get_messages(
    session_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("customer")),
):
    session = get_session_for_user(session_id, user, db)
    return ok([AgentMessageRead.model_validate(m) for m in session.messages])


@router.post(
    "/chat",
    response_model=StandardResponse[AgentChatResponse],
    dependencies=[Depends(rate_limit("agent_chat", max_requests=20, window_seconds=60))],
)
def chat(
    payload: AgentChatRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("customer")),
):
    result = chat_with_agent(payload.message, user, db, session_id=payload.session_id)
    return ok(
        AgentChatResponse(
            session_id=result["session_id"],
            user_message=AgentMessageRead.model_validate(result["user_message"]),
            assistant_message=AgentMessageRead.model_validate(result["assistant_message"]),
            tool_calls=[AgentToolCallSummary(**tc) for tc in result["tool_calls"]],
            mode=result["mode"],
        )
    )
