export const realtimeContract = {
  asyncapi: '3.0.0',
  info: {
    title: 'Healthcare realtime contract',
    version: '2.2.0',
    description: 'Consultation, notification and foreground call contract.',
  },
  servers: {
    runtime: {
      host: '{host}',
      pathname: '{socketPath}',
      protocol: 'socket.io',
      variables: {
        host: { default: 'localhost:3000' },
        socketPath: { default: '/socket.io' },
      },
      security: [{ bearerAuth: [] }],
    },
  },
  channels: {
    chat: {
      address: '/chat',
      messages: {
        join_consultation: { $ref: '#/components/messages/joinConsultation' },
        leave_consultation: { $ref: '#/components/messages/leaveConsultation' },
        get_consultation_messages: {
          $ref: '#/components/messages/getConsultationMessages',
        },
        send_consultation_message: {
          $ref: '#/components/messages/sendConsultationMessage',
        },
        consultation_message: {
          $ref: '#/components/messages/messageDocument',
        },
        joined_consultation: {
          $ref: '#/components/messages/consultationRoomResult',
        },
        left_consultation: {
          $ref: '#/components/messages/consultationRoomResult',
        },
        consultation_messages: {
          $ref: '#/components/messages/consultationMessages',
        },
        consultation_message_sent: {
          $ref: '#/components/messages/messageDocument',
        },
        join_consultation_error: {
          $ref: '#/components/messages/consultationError',
        },
        leave_consultation_error: {
          $ref: '#/components/messages/consultationError',
        },
        get_consultation_messages_error: {
          $ref: '#/components/messages/consultationError',
        },
        send_consultation_message_error: {
          $ref: '#/components/messages/consultationError',
        },
      },
    },
    consultations: {
      address: '/consultations',
      messages: {
        consultation_changed: {
          $ref: '#/components/messages/consultationChanged',
        },
        'queue.v1.changed': {
          $ref: '#/components/messages/queueChanged',
        },
        'queue.v1.called': {
          $ref: '#/components/messages/queueCalled',
        },
        'call.v1.join': { $ref: '#/components/messages/callJoin' },
        'call.v1.heartbeat': { $ref: '#/components/messages/callHeartbeat' },
        'call.v1.ready': { $ref: '#/components/messages/callReady' },
        'call.v1.offer': { $ref: '#/components/messages/callOffer' },
        'call.v1.answer': { $ref: '#/components/messages/callAnswer' },
        'call.v1.ice': { $ref: '#/components/messages/callIce' },
        'call.v1.leave': { $ref: '#/components/messages/callLeave' },
        'call.v1.end': { $ref: '#/components/messages/callEnd' },
        'call.v1.signal': { $ref: '#/components/messages/callSignal' },
        'call.invitation.v1.changed': {
          $ref: '#/components/messages/callInvitationChanged',
        },
        'auth.session.revoked.v1': {
          $ref: '#/components/messages/sessionRevoked',
        },
      },
    },
    notifications: {
      address: '/notifications',
      messages: {
        notifications: { $ref: '#/components/messages/notificationChanged' },
        'notifications.v1': {
          $ref: '#/components/messages/notificationInboxHint',
        },
        consultation_message_notification: {
          $ref: '#/components/messages/consultationMessageNotification',
        },
        account_banned: { $ref: '#/components/messages/accountBanned' },
      },
    },
    presence: {
      address: '/',
      messages: {
        userStatusChanged: { $ref: '#/components/messages/presenceChanged' },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'httpApiKey',
        in: 'user',
        description:
          'JWT in handshake.auth.token or Authorization: Bearer header',
      },
    },
    messages: {
      joinConsultation: {
        payload: { type: 'string', description: 'consultationId' },
      },
      leaveConsultation: {
        payload: { type: 'string', description: 'consultationId' },
      },
      sendConsultationMessage: {
        payload: {
          type: 'object',
          required: ['consultationId', 'senderType', 'content'],
          properties: {
            consultationId: { type: 'string' },
            senderType: { type: 'string', enum: ['patient', 'doctor'] },
            content: { type: 'string' },
            clientMessageId: { type: 'string' },
          },
        },
      },
      getConsultationMessages: {
        payload: {
          type: 'object',
          required: ['consultationId'],
          properties: {
            consultationId: { type: 'string' },
            cursor: { type: 'string' },
            limit: { type: 'integer', maximum: 100 },
          },
        },
      },
      consultationRoomResult: {
        payload: {
          type: 'object',
          required: ['consultationId'],
          properties: { consultationId: { type: 'string' } },
        },
      },
      consultationMessages: { payload: { type: 'object' } },
      consultationError: {
        description:
          'Payload for *_consultation_error, get_consultation_messages_error and send_consultation_message_error.',
        payload: {
          type: 'object',
          required: ['message'],
          properties: { message: { type: 'string' } },
        },
      },
      messageDocument: { payload: { type: 'object' } },
      consultationChanged: {
        payload: {
          type: 'object',
          required: ['action', 'consultationId', 'patientId', 'doctorId'],
        },
      },
      queueChanged: {
        description:
          'Safe queue projection for the owning Patient and assigned Doctor; reconnect must refetch REST state.',
        payload: {
          type: 'object',
          required: [
            'consultationId',
            'position',
            'estimatedWaitMinutes',
            'version',
          ],
          properties: {
            consultationId: { type: 'string' },
            position: { type: 'integer', minimum: 1 },
            estimatedWaitMinutes: {
              oneOf: [{ type: 'integer', minimum: 0 }, { type: 'null' }],
            },
            version: { type: 'string' },
          },
        },
      },
      queueCalled: {
        description:
          'The assigned Doctor called this consultation; the Patient may proceed to the consultation start flow.',
        payload: {
          type: 'object',
          required: ['consultationId', 'calledAt'],
          properties: {
            consultationId: { type: 'string' },
            calledAt: { type: 'string', format: 'date-time' },
          },
        },
      },
      callJoin: {
        description:
          'Participant asks to join a foreground 1:1 call; server derives peer and authorizes the consultation.',
        payload: {
          type: 'object',
          required: ['consultationId'],
          properties: {
            consultationId: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
          },
        },
      },
      callHeartbeat: {
        description:
          'Renews this socket device lease while the call remains authorized.',
        payload: {
          type: 'object',
          required: ['consultationId'],
          properties: { consultationId: { type: 'string' } },
        },
      },
      callReady: {
        payload: {
          type: 'object',
          required: ['consultationId'],
          properties: { consultationId: { type: 'string' } },
        },
      },
      callOffer: {
        payload: {
          type: 'object',
          required: ['consultationId', 'description'],
          properties: {
            consultationId: { type: 'string' },
            description: {
              type: 'object',
              required: ['type', 'sdp'],
              properties: {
                type: { const: 'offer' },
                sdp: { type: 'string', maxLength: 20000 },
              },
            },
          },
        },
      },
      callAnswer: {
        payload: {
          type: 'object',
          required: ['consultationId', 'description'],
          properties: {
            consultationId: { type: 'string' },
            description: {
              type: 'object',
              required: ['type', 'sdp'],
              properties: {
                type: { const: 'answer' },
                sdp: { type: 'string', maxLength: 20000 },
              },
            },
          },
        },
      },
      callIce: {
        payload: {
          type: 'object',
          required: ['consultationId', 'candidate'],
          properties: {
            consultationId: { type: 'string' },
            candidate: {
              type: 'object',
              required: ['candidate'],
              properties: {
                candidate: { type: 'string', maxLength: 4000 },
                sdpMid: { type: ['string', 'null'], maxLength: 32 },
                sdpMLineIndex: { type: ['integer', 'null'] },
              },
            },
          },
        },
      },
      callLeave: {
        payload: {
          type: 'object',
          required: ['consultationId'],
          properties: { consultationId: { type: 'string' } },
        },
      },
      callEnd: {
        description:
          'Ends local call participation and signals the peer; it does not complete the consultation.',
        payload: {
          type: 'object',
          required: ['consultationId'],
          properties: { consultationId: { type: 'string' } },
        },
      },
      callInvitationChanged: {
        description:
          'State hint for the authorized consultation participant. Refetch the invitation on reconnect.',
        payload: {
          type: 'object',
          required: ['consultationId', 'callId', 'status', 'version'],
          properties: {
            consultationId: { type: 'string' },
            callId: { type: 'string' },
            status: {
              enum: [
                'ringing',
                'accepted',
                'rejected',
                'cancelled',
                'expired',
                'ended',
              ],
            },
            version: { type: 'integer', minimum: 1 },
          },
        },
      },
      callSignal: {
        description:
          'Server routes signaling only to the authorized peer. SDP/ICE is transient and must not be persisted or logged.',
        payload: {
          type: 'object',
          required: ['version', 'consultationId', 'type', 'fromUserId'],
          properties: {
            version: { const: 1 },
            consultationId: { type: 'string' },
            type: {
              type: 'string',
              enum: [
                'peer_joined',
                'ready',
                'offer',
                'answer',
                'ice',
                'leave',
                'end',
              ],
            },
            fromUserId: { type: 'string' },
            payload: { type: 'object' },
          },
        },
      },
      sessionRevoked: {
        description:
          'Sent to the revoked session before the consultation socket is disconnected.',
        payload: {
          type: 'object',
          required: ['version', 'action'],
          properties: {
            version: { const: 1 },
            action: { const: 'reauthenticate' },
          },
        },
      },
      notificationInboxHint: {
        description:
          'Durable inbox remains authoritative; client fetches the owner-scoped notification by ID.',
        payload: {
          type: 'object',
          required: ['version', 'type', 'notificationId'],
          properties: {
            version: { const: 1 },
            type: { type: 'string' },
            action: { type: 'string' },
            notificationId: { type: 'string' },
            category: { type: 'string' },
          },
        },
      },
      notificationChanged: {
        description:
          'For care_alerts_invalidated, refetch the Doctor priority inbox and alert detail. For care_alert_consultation_linked, navigate to or refetch the linked consultation.',
        payload: {
          type: 'object',
          required: ['userId', 'action'],
          properties: {
            userId: { type: 'string' },
            action: {
              type: 'string',
              enum: [
                'send',
                'mark_read',
                'mark_all_read',
                'deleted',
                'care_alerts_invalidated',
                'care_alert_consultation_linked',
              ],
            },
            alertId: { type: 'string' },
            consultationId: { type: 'string' },
            revision: { type: 'integer', minimum: 1 },
          },
        },
      },
      consultationMessageNotification: {
        payload: {
          type: 'object',
          required: [
            'consultationId',
            'lastMessageAt',
            'lastMessageId',
            'senderId',
            'senderType',
          ],
        },
      },
      accountBanned: { payload: { type: 'null' } },
      presenceChanged: {
        payload: {
          type: 'object',
          required: ['userId', 'status'],
          properties: {
            userId: { type: 'string' },
            status: { type: 'string', enum: ['online', 'offline'] },
          },
        },
      },
      throttleError: {
        name: 'exception',
        payload: {
          type: 'object',
          properties: { message: { const: 'Too many socket events' } },
        },
      },
    },
  },
  'x-runtime-policy': {
    cors: 'CORS_ORIGINS allowlist',
    throttle:
      'Per API process; default 30 events/10 seconds per user and handler',
    reconnect: 'Refetch REST state and rejoin authorized rooms',
  },
} as const;
